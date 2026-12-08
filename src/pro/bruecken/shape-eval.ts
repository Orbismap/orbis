// How high the terrain is DRAWN where the stage's own shapes change it (digs under decks, road beds along ramps, level pads at bridge ends, cuttings before portals): a
// street lies on that, not on the raw ground. This is `src/map/shape-dem.ts` for one place (phases dig, bed, pad, cut; the landings of steps are left out, they are made while
// the streets are). src/pro may not take anything from src/map, so the math is kept here, and `src/ext/shape-eval.both.test.ts` holds the two equal. Pure: numbers in, a number out.
import type { BedShape, CutShape, DigShape, PadShape, TerrainShape } from '../../ext/types';

/** as in map/shape-dem.ts */
const BED_SLOPE = 0.5;
const BED_SHOULDER_M = 8;
const CUT_SLOPE = 1 / 1.5;
/** the sides of a tunnel's cutting are steep: a retaining wall stands there (`pro/bruecken/cutwalls.ts`) */
const CUT_WALL_SLOPE = 4;
const PAD_UNDER_M = 1.5;
const FILL_SLACK_M = 2;
const CUT_SIDE_M = 24;
const DIG_BLEND_M = 3;

const smooth = (t: number) => t * t * (3 - 2 * t);

function bedSegment(s: BedShape, k: number, x: number, y: number, h: number): number {
  const x0 = s.line[k * 2]!, y0 = s.line[k * 2 + 1]!;
  const sx = s.line[k * 2 + 2]! - x0, sy = s.line[k * 2 + 3]! - y0;
  const qx = x - x0, qy = y - y0;
  const t = Math.min(1, Math.max(0, (qx * sx + qy * sy) / (sx * sx + sy * sy || 1e-9)));
  const d = Math.hypot(qx - t * sx, qy - t * sy);
  if (d > s.half + BED_SHOULDER_M) return h;
  const z = s.z[k]! + (s.z[k + 1]! - s.z[k]!) * t;
  const target = z - (d > s.half ? (d - s.half) * BED_SLOPE : 0);
  if (target <= h) return h;
  if (s.g && target - h > Math.max(0, z - (s.g[k]! + (s.g[k + 1]! - s.g[k]!) * t)) + FILL_SLACK_M) return h;
  return target;
}

function cutSegment(s: CutShape, k: number, x: number, y: number, h: number): number {
  const x0 = s.line[k * 2]!, y0 = s.line[k * 2 + 1]!;
  const sx = s.line[k * 2 + 2]! - x0, sy = s.line[k * 2 + 3]! - y0;
  const qx = x - x0, qy = y - y0;
  const t = Math.min(1, Math.max(0, (qx * sx + qy * sy) / (sx * sx + sy * sy || 1e-9)));
  const d = Math.hypot(qx - t * sx, qy - t * sy);
  if (d > s.half + CUT_SIDE_M) return h;
  const target = s.z[k]! + (s.z[k + 1]! - s.z[k]!) * t + (d > s.half ? (d - s.half) * CUT_WALL_SLOPE : 0);
  return target < h ? target : h;
}

function digSegment(s: DigShape, k: number, x: number, y: number, h: number): number {
  const x0 = s.line[k * 2]!, y0 = s.line[k * 2 + 1]!;
  const sx = s.line[k * 2 + 2]! - x0, sy = s.line[k * 2 + 3]! - y0;
  const qx = x - x0, qy = y - y0;
  const t = Math.min(1, Math.max(0, (qx * sx + qy * sy) / (sx * sx + sy * sy || 1e-9)));
  const d = Math.hypot(qx - t * sx, qy - t * sy);
  if (d > s.half + DIG_BLEND_M) return h;
  const target = s.z[k]! + (s.z[k + 1]! - s.z[k]!) * t;
  if (target >= h) return h;
  const w = d <= s.half ? 1 : smooth(1 - (d - s.half) / DIG_BLEND_M);
  return h - (h - target) * w;
}

function padPoint(s: PadShape, x: number, y: number, h: number): number {
  const qx = x - s.x, qy = y - s.y;
  const a = qx * s.dx + qy * s.dy, c = -qx * s.dy + qy * s.dx;
  const d = Math.hypot(a < 0 ? 0 : Math.max(0, a - s.len), Math.max(0, Math.abs(c) - s.half));
  if (d > s.blend) return h;
  if (s.g !== undefined && (s.z > h ? s.z - h > Math.max(0, s.z - s.g) + FILL_SLACK_M : h - s.z > Math.max(0, s.g - s.z) + FILL_SLACK_M)) return h;
  const out = s.z >= h ? Math.max(h, s.z - d * BED_SLOPE) : Math.min(h, s.z + d * CUT_SLOPE);
  if (a >= 0) return out;
  return a <= -PAD_UNDER_M ? h : h + (out - h) * smooth(1 + a / PAD_UNDER_M);
}

/** the place the shapes can change, [xmin, ymin, xmax, ymax] in their group's metres (the landings of steps are not evaluated: not counted) */
export function reachBox(shapes: readonly TerrainShape[]): [number, number, number, number] | null {
  let box: [number, number, number, number] | null = null;
  const grow = (x0: number, y0: number, x1: number, y1: number) => { box = box ? [Math.min(box[0], x0), Math.min(box[1], y0), Math.max(box[2], x1), Math.max(box[3], y1)] : [x0, y0, x1, y1]; };
  for (const s of shapes) {
    if ('line' in s) {
      const r = s.half + (s.kind === 'bed' ? BED_SHOULDER_M : s.kind === 'dig' ? DIG_BLEND_M : CUT_SIDE_M);
      for (let i = 0; i < s.line.length; i += 2) grow(s.line[i]! - r, s.line[i + 1]! - r, s.line[i]! + r, s.line[i + 1]! + r);
    } else if (s.kind === 'pad') { const r = s.len + s.half + s.blend + PAD_UNDER_M; grow(s.x - r, s.y - r, s.x + r, s.y + r); }
  }
  return box;
}

/** the phases, in the map's order; the landings of steps ('stairs') are made while the streets are built and are not evaluated */
export const PHASES = ['dig', 'bed', 'pad', 'late', 'cut'] as const;

/** the height at (x, y) (a group's metres) after one phase of the shapes has changed `h` */
export function phaseBy(phase: (typeof PHASES)[number], shapes: readonly TerrainShape[], x: number, y: number, h: number): number {
  for (const s of shapes) {
    if (!('line' in s)) { if (s.kind === 'pad' && phase === 'pad') h = padPoint(s, x, y, h); continue; }
    if ((s.kind === 'dig' && s.late ? 'late' : s.kind) !== phase) continue;
    // nothing is shaped behind the start of a line (under the bridge, over a tunnel's bore)
    if ((x - s.line[0]!) * (s.line[2]! - s.line[0]!) + (y - s.line[1]!) * (s.line[3]! - s.line[1]!) < 0) continue;
    for (let k = 0; k + 1 < s.z.length; k++) h = s.kind === 'bed' ? bedSegment(s, k, x, y, h) : s.kind === 'dig' ? digSegment(s, k, x, y, h) : cutSegment(s, k, x, y, h);
  }
  return h;
}

/** the height at (x, y) of raw ground `h` as one group's shapes draw it */
export function shapedBy(shapes: readonly TerrainShape[], x: number, y: number, h: number): number {
  for (const phase of PHASES) h = phaseBy(phase, shapes, x, y, h);
  return h;
}
