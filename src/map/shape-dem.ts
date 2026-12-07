// Shapes the heights of one elevation tile by the shapes of the solved bridges, tunnels and steps (`ext/types.ts`). Pure: a Float32 grid in,
// the same grid changed out, no canvas, no map. Every pixel is shaped by its own position (the lng/lat of its centre, measured in metres from the
// anchor of each group), so two tiles side by side, or the same place at two zooms, are shaped by the same function and agree at the seams.
//
// The order is fixed, whatever order the groups came in (they are sorted by id):
//   0. the bridge out of the terrain: under a deck the terrain is lowered (only down) to the ground without the bridge (the elevation tiles hold the bridges: a ridge up to the deck);
//   1. road beds: the terrain is raised to the road (only up), the largest of all beds wins, so their order does not matter;
//   2. pads: level at the end of a bridge (cut or fill), blended into the surroundings, then the level ground under a whole place;
//   3. tunnel cuts: lowered to the road (only down), the lowest of all wins;
//   (before the cuts: late digs, under the streets);
//   4. the ends of steps: a short level landing, as the pads.
import type { AreaShape, BedShape, CutShape, DigShape, PadShape, ShapeGroup, TerrainShape } from '../ext/types';
import { DEM_SIZE } from './terrarium';

/** Tiles are shaped from this zoom on. The solver reads its ground at zoom 14 (about 3 m a pixel in Berlin), bridges are modelled from zoom 14.5, and a road is 6 to 10 m wide: at zoom 13 a pixel is 6 m and a bed would be one or two of them, shaped by chance. */
export const SHAPE_MIN_ZOOM = 14;

/** a bed's shoulder falls this much a metre (an embankment of 1 : 2) and ends this far from the road's edge (m) */
export const BED_SLOPE = 0.5;
export const BED_SHOULDER_M = 8;
/** a cutting's sides rise this much a metre (1 : 1.5) and end this far from the road's edge (m) */
export const CUT_SLOPE = 1 / 1.5;
/** the sides of a tunnel's cutting are steep: a retaining wall stands there (`pro/bruecken/cutwalls.ts`) */
export const CUT_WALL_SLOPE = 4;
export const CUT_SIDE_M = 24;
/** the terrain under a deck is lowered fully across the deck and fades out over this beyond its edge (m) */
export const DIG_BLEND_M = 3;
/** under a deck a pad fades out within this long (m) */
export const PAD_UNDER_M = 1.5;
/** ground is filled or cut only this far (m) beyond what the solver read under the road: a river or a pit beside a road stays, a hill over a road is not cut away */
export const FILL_SLACK_M = 2;

/** metres per degree of latitude of the shapes' frames (scene.ts of the extension has the same number: a test keeps them equal) */
export const SHAPE_M_PER_DEG = 111_200;
const N = DEM_SIZE;
const RAD = Math.PI / 180;

/** [west, south, east, north] of a tile */
export function tileBox(z: number, x: number, y: number): [number, number, number, number] {
  const n = 2 ** z;
  const lat = (ty: number) => Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n))) / RAD;
  return [(x / n) * 360 - 180, lat(y + 1), ((x + 1) / n) * 360 - 180, lat(y)];
}

/** the groups whose shapes can change the tile */
export function groupsTouching(groups: Iterable<ShapeGroup>, z: number, x: number, y: number): ShapeGroup[] {
  const [w, s, e, n] = tileBox(z, x, y);
  const out: ShapeGroup[] = [];
  for (const g of groups) if (g.box[0] <= e && g.box[2] >= w && g.box[1] <= n && g.box[3] >= s) out.push(g);
  return out;
}

/** longitude (degrees) and latitude of every pixel centre of the tile */
function pixelPlaces(z: number, x: number, y: number): { lng: Float64Array; lat: Float64Array } {
  const n = 2 ** z;
  const lng = new Float64Array(N), lat = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    lng[i] = ((x + (i + 0.5) / N) / n) * 360 - 180;
    lat[i] = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + (i + 0.5) / N)) / n))) / RAD;
  }
  return { lng, lat };
}

/** the part of the tile (pixel columns i0..i1, rows j0..j1, inclusive) a box [xmin, ymin, xmax, ymax] of a group's metres reaches; null: none */
function windowOf(box: readonly [number, number, number, number], px: Float64Array, py: Float64Array): [number, number, number, number] | null {
  // px grows with the column, py falls with the row: the first index (bisection) where the condition holds
  const first = (holds: (k: number) => boolean) => { let l = 0, h = N; while (l < h) { const m = (l + h) >> 1; if (holds(m)) h = m; else l = m + 1; } return l; };
  const i0 = first((k) => px[k]! >= box[0]), i1 = first((k) => px[k]! > box[2]) - 1;
  const j0 = first((k) => py[k]! <= box[3]), j1 = first((k) => py[k]! < box[1]) - 1;
  return i0 > i1 || j0 > j1 ? null : [i0, i1, j0, j1];
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** the place a pad can change, [xmin, ymin, xmax, ymax] in its group's metres */
function reachOf(s: PadShape): [number, number, number, number] {
  const vx = -s.dy, vy = s.dx;
  const cs = [[-PAD_UNDER_M, s.half], [-PAD_UNDER_M, -s.half], [s.len, s.half], [s.len, -s.half]].map(([a, c]) => [s.x + s.dx * a! + vx * c!, s.y + s.dy * a! + vy * c!] as const);
  return [Math.min(...cs.map((c) => c[0])) - s.blend, Math.min(...cs.map((c) => c[1])) - s.blend, Math.max(...cs.map((c) => c[0])) + s.blend, Math.max(...cs.map((c) => c[1])) + s.blend];
}

/** the height at (x, y) once the stretch k..k+1 of a road bed has raised it (never lower than `h`) */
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
  // the road stands this high over the ground the solver read: a place further below the road than that (and a little more) is a pit, a river
  if (s.g && target - h > Math.max(0, z - (s.g[k]! + (s.g[k + 1]! - s.g[k]!) * t)) + FILL_SLACK_M) return h;
  return target;
}

/** the height at (x, y) once the stretch k..k+1 of a cutting has lowered it (never higher than `h`) */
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

/** the height at (x, y) once the stretch k..k+1 of a deck's footprint has lowered it to the bridge-free ground (never higher than `h`) */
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

/** whether (x, y) lies behind the start of a line, on the far side of the line across its first stretch: nothing is shaped there (the ground under a bridge, over a tunnel's bore stays) */
function behindStart(line: readonly number[], x: number, y: number): boolean {
  return (x - line[0]!) * (line[2]! - line[0]!) + (y - line[1]!) * (line[3]! - line[1]!) < 0;
}

/**
 * the height at (x, y) once a pad has levelled it: all the way on the pad; around it a fill falls away by the embankment slope and a cut rises by the
 * slope of a cutting, until they meet `h` (a fill never lowers, a cut never raises ground that is already beyond them); no further than `blend` metres
 */
function padPoint(s: PadShape, x: number, y: number, h: number): number {
  const qx = x - s.x, qy = y - s.y;
  const a = qx * s.dx + qy * s.dy, c = -qx * s.dy + qy * s.dx;
  const d = Math.hypot(a < 0 ? 0 : Math.max(0, a - s.len), Math.max(0, Math.abs(c) - s.half));
  if (d > s.blend) return h;
  // ground far off what the solver read at the end (a river below, a hill above) is left as it is
  if (s.g !== undefined && (s.z > h ? s.z - h > Math.max(0, s.z - s.g) + FILL_SLACK_M : h - s.z > Math.max(0, s.g - s.z) + FILL_SLACK_M)) return h;
  const out = s.z >= h ? Math.max(h, s.z - d * BED_SLOPE) : Math.min(h, s.z + d * CUT_SLOPE);
  // behind the end (under the deck) it fades out within a metre or two: it must not eat into the ground a deck stands over
  if (a >= 0) return out;
  return a <= -PAD_UNDER_M ? h : h + (out - h) * smooth(1 + a / PAD_UNDER_M);
}

/** the place an area can change */
function areaReach(s: AreaShape): [number, number, number, number] {
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const r of s.rings) {
    for (let i = 0; i + 1 < r.length; i += 2) {
      box[0] = Math.min(box[0], r[i]! - s.blend); box[1] = Math.min(box[1], r[i + 1]! - s.blend);
      box[2] = Math.max(box[2], r[i]! + s.blend); box[3] = Math.max(box[3], r[i + 1]! + s.blend);
    }
  }
  return box;
}

/** the height at (x, y) once an area has levelled it: `z` inside; outside as around a pad */
function areaPoint(s: AreaShape, x: number, y: number, h: number): number {
  let inside = false, near = Infinity;
  for (const r of s.rings) {
    for (let i = 0, j = r.length - 2; i + 1 < r.length; j = i, i += 2) {
      const ax = r[j]!, ay = r[j + 1]!, bx = r[i]!, by = r[i + 1]!;
      if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) inside = !inside;
      // an edge farther off than what is known already needs no distance
      if (Math.min(ax, bx) - x > near || x - Math.max(ax, bx) > near || Math.min(ay, by) - y > near || y - Math.max(ay, by) > near) continue;
      const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1e-9)));
      near = Math.min(near, Math.hypot(x - ax - dx * t, y - ay - dy * t));
    }
  }
  if (inside) return s.z;
  if (near > s.blend) return h;
  return s.z >= h ? Math.max(h, s.z - near * BED_SLOPE) : Math.min(h, s.z + near * CUT_SLOPE);
}

const PHASES = ['dig', 'bed', 'pad', 'area', 'late', 'cut', 'stairs'] as const;
/** the phase a shape is applied in: its kind, a late dig after the raising ones */
const phaseOf = (s: TerrainShape) => (s.kind === 'dig' && s.late ? 'late' : s.kind);
/** `area` is not a kind of `shapes`: its phase takes the groups' `areas` */
/** one stretch of a line shape applied to one place */
function lineSegment(s: BedShape | CutShape | DigShape, k: number, x: number, y: number, h: number): number {
  return s.kind === 'bed' ? bedSegment(s, k, x, y, h) : s.kind === 'dig' ? digSegment(s, k, x, y, h) : cutSegment(s, k, x, y, h);
}
/** one shape applied to one place */
function point(s: TerrainShape, x: number, y: number, h: number): number {
  if (!('line' in s)) return padPoint(s, x, y, h);
  if (behindStart(s.line, x, y)) return h;
  for (let k = 0; k + 1 < s.z.length; k++) h = lineSegment(s, k, x, y, h);
  return h;
}

const byId = (a: ShapeGroup, b: ShapeGroup) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const frameOf = (g: ShapeGroup) => SHAPE_M_PER_DEG * Math.cos(g.anchor[1] * RAD);

/** The height at a place (degrees) that a raw height `h` there becomes: what `shapeTile` makes of a pixel centre, for one point (tests, tools). */
export function shapedAt(groups: readonly ShapeGroup[], lng: number, lat: number, h: number): number {
  const mine = groups.slice().sort(byId);
  for (const phase of PHASES) {
    for (const g of mine) {
      const x = (lng - g.anchor[0]) * frameOf(g), y = (lat - g.anchor[1]) * SHAPE_M_PER_DEG;
      if (phase === 'area') for (const a of g.areas ?? []) h = areaPoint(a, x, y, h);
      for (const s of g.shapes) if (phaseOf(s) === phase) h = point(s, x, y, h);
    }
  }
  return h;
}

/**
 * Shapes the heights of the tile z/x/y (512 × 512, row by row, metres) by the groups, in place; returns whether anything changed. Pixels no shape reaches are not touched.
 */
export function shapeTile(h: Float32Array, z: number, x: number, y: number, groups: readonly ShapeGroup[]): boolean {
  const mine = groupsTouching(groups, z, x, y).sort(byId);
  if (!mine.length) return false;
  const { lng, lat } = pixelPlaces(z, x, y);
  // every group's pixels in its own metres: x east (by column), y north (by row)
  const frames = mine.map((g) => {
    const kx = frameOf(g);
    return { px: lng.map((v) => (v - g.anchor[0]) * kx), py: lat.map((v) => (v - g.anchor[1]) * SHAPE_M_PER_DEG) };
  });
  const before = h.slice();
  for (const phase of PHASES) {
    mine.forEach((g, k) => {
      const { px, py } = frames[k]!;
      if (phase === 'area') {
        for (const a of g.areas ?? []) {
          const w = windowOf(areaReach(a), px, py);
          if (w) for (let j = w[2]; j <= w[3]; j++) for (let i = w[0]; i <= w[1]; i++) h[j * N + i] = areaPoint(a, px[i]!, py[j]!, h[j * N + i]!);
        }
      }
      for (const s of g.shapes) {
        if (phaseOf(s) !== phase) continue;
        if (!('line' in s)) {
          const w = windowOf(reachOf(s), px, py);
          if (w) for (let j = w[2]; j <= w[3]; j++) for (let i = w[0]; i <= w[1]; i++) h[j * N + i] = padPoint(s, px[i]!, py[j]!, h[j * N + i]!);
          continue;
        }
        // a line stretch by stretch: each reaches only the pixels near it (the stretches' results combine by max or min, so their order does not matter)
        const r = s.half + (s.kind === 'bed' ? BED_SHOULDER_M : s.kind === 'dig' ? DIG_BLEND_M : CUT_SIDE_M);
        for (let k = 0; k + 1 < s.z.length; k++) {
          const xa = s.line[k * 2]!, ya = s.line[k * 2 + 1]!, xb = s.line[k * 2 + 2]!, yb = s.line[k * 2 + 3]!;
          const w = windowOf([Math.min(xa, xb) - r, Math.min(ya, yb) - r, Math.max(xa, xb) + r, Math.max(ya, yb) + r], px, py);
          if (!w) continue;
          for (let j = w[2]; j <= w[3]; j++) {
            for (let i = w[0]; i <= w[1]; i++) {
              if (behindStart(s.line, px[i]!, py[j]!)) continue;
              h[j * N + i] = lineSegment(s, k, px[i]!, py[j]!, h[j * N + i]!);
            }
          }
        }
      }
    });
  }
  for (let i = 0; i < h.length; i++) if (h[i] !== before[i]) return true;
  return false;
}
