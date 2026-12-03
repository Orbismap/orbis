// The streets at ground level as part of one system with the bridges: every road a low slab (asphalt on top, the kerb a step lower beside it,
// its edge going down into the ground), its markings painted on it, and steps built as real stairs. The ramps up to a bridge are not pieces of
// their own any more: the road under a ramp IS the ramp (a `Lift` raises it), so the street, the ramp and the deck are one surface.
// Pure functions in local metres (x east, y north, z up, z = height above sea level as the terrain model gives it); no three.js, no map.
import type { StepHints } from '../../ext/types';
import { densify, MID_PATTERN, MID_W, sideNormals, Soup, type Mid, type Palette, type Rgb, type XY } from './deck';

/** the top of a road's asphalt over the ground (as a bridge deck rests on it: profile.ts LIFT_M) and of a footway's (lower: a road crossing it lies on top) */
export const ROAD_TOP = 0.12;
export const PATH_TOP = 0.07;
/** the kerb beside the asphalt: this wide (m; a deck's kerb is as wide, so the edges run on) and this far below the asphalt */
export const KERB_W = 0.7;
const KERB_DROP = 0.05;
/** the edge of a slab reaches this far into the ground (m): no gap where the terrain is a little higher than read */
const SKIRT = 0.35;
/** paint over the surface (m) */
const PAINT = 0.03;
/** a road raised more than this over the ground is a ramp: walls of concrete, and above PARAPET_FROM parapets (m) */
const RAISED = 0.5;
const PARAPET_FROM = 1.2;
/** how long the kerb takes to turn from a bridge's to the street's (m, as the flat markings blend it) */
const KERB_TAPER = 14;
/** densities (m): streets follow the terrain at this step, steps are this high */
export const ROAD_STEP = 6;
const RISER = 0.16;

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scale = (c: Rgb, k: number): Rgb => [c[0] * k, c[1] * k, c[2] * k];
const UP = [0, 0, 1];

/**
 * A raised line a road follows: the ramp up to a bridge end (or the link between two). Where a road runs along it (within its half width, the same
 * way), the road's top is the lift's.
 */
export interface Lift { p: readonly XY[]; z: readonly number[]; half: number }

interface LiftPoint { x: number; y: number; z: number; slope: number; tx: number; ty: number; half: number; lift: number; reach: number }

/** The lifts in a grid: the height a road has where one runs, and which lifts a road took (the others are built as ramps of their own). */
export class LiftIndex {
  private cells = new Map<string, LiftPoint[]>();
  private readonly size = 16;
  private reach = 0;
  readonly used = new Set<number>();
  constructor(lifts: readonly Lift[]) {
    lifts.forEach((l, k) => {
      for (let i = 0; i < l.p.length; i++) {
        const a = l.p[Math.max(0, i - 1)]!, b = l.p[Math.min(l.p.length - 1, i + 1)]!;
        const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const j = Math.min(l.p.length - 1, i + 1), h = Math.max(0, i - 1);
        const slope = (l.z[j]! - l.z[h]!) / d;
        // as far along as half the longer of its two segments: every place of the line is reached from one of its points
        const seg = (u: XY, w: XY) => Math.hypot(w[0] - u[0], w[1] - u[1]);
        const reach = Math.max(seg(l.p[h]!, l.p[i]!), seg(l.p[i]!, l.p[j]!)) / 2 + 0.5;
        const v: LiftPoint = { x: l.p[i]![0], y: l.p[i]![1], z: l.z[i]!, slope, tx: (b[0] - a[0]) / d, ty: (b[1] - a[1]) / d, half: l.half, lift: k, reach };
        this.reach = Math.max(this.reach, reach + l.half);
        const key = `${Math.floor(v.x / this.size)},${Math.floor(v.y / this.size)}`;
        (this.cells.get(key) ?? this.cells.set(key, []).get(key)!).push(v);
      }
    });
  }

  /** The top of a lift at a place for a road heading (tx, ty) there, undefined where none runs; `mark`: the lift counts as taken. */
  at(x: number, y: number, tx: number, ty: number, mark = false): number | undefined {
    let best: number | undefined;
    const r = Math.ceil(this.reach / this.size);
    const cx = Math.floor(x / this.size), cy = Math.floor(y / this.size);
    for (let i = cx - r; i <= cx + r; i++) for (let j = cy - r; j <= cy + r; j++) for (const v of this.cells.get(`${i},${j}`) ?? []) {
      if (Math.abs(v.tx * tx + v.ty * ty) < 0.8) continue;
      const dx = x - v.x, dy = y - v.y;
      const along = dx * v.tx + dy * v.ty;
      if (Math.abs(along) > v.reach || Math.abs(dy * v.tx - dx * v.ty) > v.half) continue;
      const z = v.z + v.slope * along;
      if (best === undefined || z > best) best = z;
      if (mark) this.used.add(v.lift);
    }
    return best;
  }
}

/**
 * The surfaces of the streets as they are built (each segment a plane: level across, straight between two points), to paint on them exactly:
 * a marking takes the height of the highest street surface at its place, not the terrain's there (on a slope across the road that would lie
 * under the asphalt on one side and over it on the other).
 */
export class SurfaceIndex {
  private cells = new Map<string, number[]>();
  private segs: { ax: number; ay: number; az: number; bx: number; by: number; bz: number; half: number; id: number }[] = [];
  private readonly size = 12;
  private reach = 0;

  add(id: number, p: readonly XY[], top: readonly number[], half: number) {
    for (let i = 0; i < p.length - 1; i++) {
      const k = this.segs.length;
      const [a, b] = [p[i]!, p[i + 1]!];
      this.segs.push({ ax: a[0], ay: a[1], az: top[i]!, bx: b[0], by: b[1], bz: top[i + 1]!, half, id });
      const r = half + Math.hypot(b[0] - a[0], b[1] - a[1]) / 2;
      this.reach = Math.max(this.reach, r);
      const key = `${Math.floor((a[0] + b[0]) / 2 / this.size)},${Math.floor((a[1] + b[1]) / 2 / this.size)}`;
      (this.cells.get(key) ?? this.cells.set(key, []).get(key)!).push(k);
    }
  }

  /** The highest surface at a place (within a street's half width plus `margin`), and the street it belongs to; `except`: not that street. */
  at(x: number, y: number, margin = 0, except = -1): { z: number; id: number } | undefined {
    let best: { z: number; id: number } | undefined;
    const r = Math.ceil((this.reach + margin) / this.size);
    const cx = Math.floor(x / this.size), cy = Math.floor(y / this.size);
    for (let i = cx - r; i <= cx + r; i++) for (let j = cy - r; j <= cy + r; j++) for (const k of this.cells.get(`${i},${j}`) ?? []) {
      const g = this.segs[k]!;
      if (g.id === except) continue;
      const dx = g.bx - g.ax, dy = g.by - g.ay;
      const l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - g.ax) * dx + (y - g.ay) * dy) / l2));
      const px = g.ax + dx * t, py = g.ay + dy * t;
      if (Math.hypot(x - px, y - py) > g.half + margin) continue;
      const z = g.az + (g.bz - g.az) * t;
      if (!best || z > best.z) best = { z, id: g.id };
    }
    return best;
  }
}

/** What a street is built from: its line densified, the top of its surface and the terrain at every point. */
export interface StreetInput {
  p: readonly XY[];
  top: readonly number[];
  ground: readonly number[];
  /** half width of the surface (m) */
  half: number;
  /** a road with a kerb, or a footway / cycle way without */
  kerb: boolean;
  surface: Rgb;
  /** the kerb's colour at every point (it turns into a bridge's near one) */
  kerbRgb?: readonly Rgb[];
  /** a round end at the start / the end (default both): none where the street ends on another one (it would show as a disc on it) */
  caps?: readonly [boolean, boolean];
}

/** The slab of one street: the surface, the kerb a step lower on both sides, the edges down into the ground, round ends; parapets where it is a ramp. */
export function buildStreet(out: Soup, input: StreetInput, C: Palette): void {
  const { p, top, ground, half } = input;
  const n = p.length;
  if (n < 2) return;
  const nm = sideNormals(p);
  const kw = input.kerb ? KERB_W : 0;
  const edge = half + kw;
  const at = (i: number, off: number, z: number) => [p[i]![0] + nm[i]![0] * off, p[i]![1] + nm[i]![1] * off, z];
  const kerbAt = (i: number) => input.kerbRgb?.[i] ?? C.groundKerb;
  const raised = (i: number) => top[i]! - ground[i]! > RAISED;
  const sideRgb = (i: number): Rgb => (raised(i) ? C.wall : scale(input.kerb ? kerbAt(i) : input.surface, 0.8));
  for (let i = 0; i < n - 1; i++) {
    const j = i + 1;
    const [zi, zj] = [top[i]!, top[j]!];
    const [ki, kj] = [zi - (input.kerb ? KERB_DROP : 0), zj - (input.kerb ? KERB_DROP : 0)];
    const [bi, bj] = [Math.min(ground[i]!, ki) - SKIRT, Math.min(ground[j]!, kj) - SKIRT];
    out.quad(at(i, half, zi), at(i, -half, zi), at(j, -half, zj), at(j, half, zj), input.surface, UP);
    if (input.kerb) {
      out.quad(at(i, edge, ki), at(i, half, ki), at(j, half, kj), at(j, edge, kj), [kerbAt(i), kerbAt(i), kerbAt(j), kerbAt(j)], UP);
      out.quad(at(i, -half, ki), at(i, -edge, ki), at(j, -edge, kj), at(j, -half, kj), [kerbAt(i), kerbAt(i), kerbAt(j), kerbAt(j)], UP);
    }
    for (const side of [1, -1]) {
      const o = side * edge;
      const outward = [nm[i]![0] * side, nm[i]![1] * side, 0];
      const [si, sj] = [sideRgb(i), sideRgb(j)];
      out.quad(at(i, o, ki), at(j, o, kj), at(j, o, bj), at(i, o, bi), [si, sj, scale(sj, 0.6), scale(si, 0.6)], outward);
      // a ramp high over the ground has parapets, as the deck it leads to
      if (input.kerb && top[i]! - ground[i]! > PARAPET_FROM && top[j]! - ground[j]! > PARAPET_FROM) {
        const h = 1.0, w = 0.45;
        const inner = side * (edge - w);
        const inward = [-outward[0]!, -outward[1]!, 0];
        out.quad(at(i, o, ki), at(j, o, kj), at(j, o, kj + h), at(i, o, ki + h), C.parapet, outward);
        out.quad(at(i, inner, ki), at(j, inner, kj), at(j, inner, kj + h), at(i, inner, ki + h), scale(C.parapet, 0.85), inward);
        out.quad(at(i, o, ki + h), at(j, o, kj + h), at(j, inner, kj + h), at(i, inner, ki + h), C.parapet, UP);
      }
    }
  }
  // round ends: a dead end is round, and where a street ends on another the round end lies inside it
  for (const end of [0, n - 1]) {
    if (input.caps && !input.caps[end === 0 ? 0 : 1]) continue;
    const i = end, j = end === 0 ? 1 : n - 2;
    const dx = p[i]![0] - p[j]![0], dy = p[i]![1] - p[j]![1];
    const l = Math.hypot(dx, dy) || 1;
    const [fx, fy] = [dx / l, dy / l];
    const [nx, ny] = [-fy, fx];
    const z = top[i]!, kz = z - (input.kerb ? KERB_DROP : 0), bz = Math.min(ground[i]!, kz) - SKIRT;
    const [x, y] = p[i]!;
    const SEG = 6;
    const ring = (r: number, k: number, zz: number) => {
      const a = (Math.PI * k) / SEG;
      const c = Math.cos(a), s = Math.sin(a);
      return [x + (nx * c + fx * s) * r, y + (ny * c + fy * s) * r, zz];
    };
    for (let k = 0; k < SEG; k++) {
      out.tri([x, y, z], ring(half, k, z), ring(half, k + 1, z), input.surface, UP);
      if (input.kerb) out.quad(ring(half, k, kz), ring(edge, k, kz), ring(edge, k + 1, kz), ring(half, k + 1, kz), kerbAt(i), UP);
      const a = (Math.PI * (k + 0.5)) / SEG;
      const outward = [nx * Math.cos(a) + fx * Math.sin(a), ny * Math.cos(a) + fy * Math.sin(a), 0];
      const s = sideRgb(i);
      out.quad(ring(edge, k, kz), ring(edge, k + 1, kz), ring(edge, k + 1, bz), ring(edge, k, bz), [s, s, scale(s, 0.6), scale(s, 0.6)], outward);
    }
  }
}

/** A dashed centre line on a surface, the dashes from the line's start as the flat markings lay them; `topAt` gives the surface's height. */
export function buildDashes(out: Soup, line: readonly XY[], mid: Exclude<Mid, ''>, topAt: (x: number, y: number) => number, C: Palette): void {
  const [dash, gap] = MID_PATTERN[mid];
  const { p, s } = densify(line, 2);
  const n = p.length;
  if (n < 2) return;
  const total = s[n - 1]!;
  // the dashes run forward along the line: the segment is searched from where the last one was found (linear, not quadratic, in the points)
  let i = 0;
  const point = (d: number) => {
    while (i > 0 && s[i]! > d) i--;
    while (i < n - 2 && s[i + 1]! < d) i++;
    const t = Math.min(1, Math.max(0, (d - s[i]!) / ((s[i + 1]! - s[i]!) || 1)));
    const dx = p[i + 1]![0] - p[i]![0], dy = p[i + 1]![1] - p[i]![1];
    const l = Math.hypot(dx, dy) || 1;
    return { x: p[i]![0] + dx * t, y: p[i]![1] + dy * t, tx: dx / l, ty: dy / l, i };
  };
  const w = MID_W / 2;
  for (let d0 = 0; d0 < total - 0.3; d0 += dash + gap) {
    const d1 = Math.min(total, d0 + dash);
    const a0 = point(d0);
    const stops = [a0];
    for (let k = a0.i + 1; k < n && s[k]! < d1; k++) if (s[k]! > d0) stops.push(point(s[k]!));
    stops.push(point(d1));
    for (let k = 0; k < stops.length - 1; k++) {
      const a = stops[k]!, b = stops[k + 1]!;
      const za = topAt(a.x, a.y) + PAINT, zb = topAt(b.x, b.y) + PAINT;
      out.quad([a.x - a.ty * w, a.y + a.tx * w, za], [a.x + a.ty * w, a.y - a.tx * w, za], [b.x + b.ty * w, b.y - b.tx * w, zb], [b.x - b.ty * w, b.y + b.tx * w, zb], C.mark, UP);
    }
  }
}

/** The shape of a oneway arrow (m, pointing +y): a shaft and a head, 3.2 m long */
const ARROW: [number, number][][] = [
  [[-0.14, -1.6], [0.14, -1.6], [0.14, 0.4], [-0.14, 0.4]],
  [[-0.55, 0.4], [0.55, 0.4], [0, 1.6]],
];

/** A oneway arrow painted on the surface at `at`, heading `rot` degrees clockwise from north. */
export function buildArrow(out: Soup, at: XY, rot: number, topAt: (x: number, y: number) => number, C: Palette): void {
  const a = (rot * Math.PI) / 180;
  const fx = Math.sin(a), fy = Math.cos(a);
  const P = ([u, v]: [number, number]) => { const x = at[0] + fy * u + fx * v, y = at[1] - fx * u + fy * v; return [x, y, topAt(x, y) + PAINT]; };
  const [shaft, head] = ARROW as [[number, number][], [number, number][]];
  out.quad(P(shaft[0]!), P(shaft[1]!), P(shaft[2]!), P(shaft[3]!), C.mark, UP);
  out.tri(P(head[0]!), P(head[1]!), P(head[2]!), C.mark, UP);
}

/** The stripes of a zebra crossing (each four corners) painted on the surface (`topAt`: its height at a place). */
export function buildZebra(out: Soup, stripes: readonly (readonly XY[])[], topAt: (x: number, y: number) => number, C: Palette): void {
  const rgb = mix(C.road, C.mark, 0.8);
  for (const q of stripes) {
    if (q.length < 4) continue;
    const P = (c: XY) => [c[0], c[1], topAt(c[0], c[1]) + PAINT];
    out.quad(P(q[0]!), P(q[1]!), P(q[2]!), P(q[3]!), rgb, UP);
  }
}

/** The terrain may say the other end of a flight is the top (by more than this) against the hint's `incline`: it wins then (m) */
export const HINT_DEM_M = 2;
/** a handrail's height over the treads, its posts' spacing along the flight (m), and the width of a ramp strip beside the steps */
const RAIL_H = 0.95;
const POST_M = 2.4;
const RAMP_W = 0.7;

/**
 * The heights at the start and the end of a flight as the hint tiles' `incline` has them: the hint says which end is the top. Where the terrain
 * (`from` and `to`) says the other end is higher by more than HINT_DEM_M, the terrain wins; where it says it by less (or says nothing), the higher of
 * the two heights goes to the end the hint names.
 */
export function inclined(from: number, to: number, incline?: 'up' | 'down'): [number, number] {
  if (!incline) return [from, to];
  const endTop = incline === 'up';
  if (endTop === to > from || Math.abs(to - from) > HINT_DEM_M) return [from, to];
  const [lo, hi] = [Math.min(from, to), Math.max(from, to)];
  return endTop ? [lo, hi] : [hi, lo];
}

/** The sides a handrail stands on (offsets in half widths across the flight: +1 is left of the line's direction, 0 the middle); left and right are as seen going up. */
export function railSides(handrail: StepHints['handrail'], climbsAlong: boolean): number[] {
  const left = climbsAlong ? 1 : -1;
  return handrail === 'both' ? [1, -1] : handrail === 'left' ? [left] : handrail === 'right' ? [-left] : handrail === 'center' ? [0] : [];
}

/**
 * A flight of steps from one end of its line to the other: the top at the start is `from`, at the end `to` (the ground, or the deck of the
 * footbridge it leads up to), every step one block down into the ground, its nosing light. Nearly level: a footway.
 * `hint` (the hint tiles, `StepHints`): `incline` says which end is the top (see `inclined`), `stepCount` how many treads there are, `handrail` puts a
 * rail on the sides it names (left and right as seen going up), `ramp` a narrow ramp strip along the right side.
 */
export function buildSteps(out: Soup, line: readonly XY[], from0: number, to0: number, groundAt: (x: number, y: number) => number, width: number, C: Palette, hint?: StepHints): number {
  const { p, s } = densify(line, 1);
  const n = p.length;
  if (n < 2) return 0;
  const [from, to] = inclined(from0, to0, hint?.incline);
  const total = s[n - 1]!;
  const rise = to - from;
  const half = width / 2;
  if (Math.abs(rise) < 2 * RISER || total < 0.8) {
    buildStreet(out, { p, top: p.map((_, i) => from + (rise * s[i]!) / (total || 1)), ground: p.map(([x, y]) => groundAt(x, y)), half, kerb: false, surface: C.steps }, C);
    return 0;
  }
  const count = hint?.stepCount && hint.stepCount >= 2 ? Math.min(400, Math.round(hint.stepCount)) : Math.max(2, Math.min(400, Math.round(Math.abs(rise) / RISER)));
  const point = (d: number) => {
    let i = 0;
    while (i < n - 2 && s[i + 1]! < d) i++;
    const t = Math.min(1, Math.max(0, (d - s[i]!) / ((s[i + 1]! - s[i]!) || 1)));
    const dx = p[i + 1]![0] - p[i]![0], dy = p[i + 1]![1] - p[i]![1];
    const l = Math.hypot(dx, dy) || 1;
    return { x: p[i]![0] + dx * t, y: p[i]![1] + dy * t, nx: -dy / l, ny: dx / l, tx: dx / l, ty: dy / l };
  };
  const lin = (d: number) => from + (rise * d) / total;
  const tread = C.steps, riser = scale(C.steps, 0.7), side = scale(C.wall, 0.9), nosing = mix(C.steps, C.mark, 0.45);
  for (let k = 0; k < count; k++) {
    const d0 = (total * k) / count, d1 = (total * (k + 1)) / count;
    const a = point(d0), b = point(d1);
    const z = Math.max(lin(d0), lin(d1));
    const base = Math.min(groundAt(a.x, a.y), groundAt(b.x, b.y), z) - SKIRT;
    const c = (q: typeof a, o: number, zz: number) => [q.x + q.nx * o, q.y + q.ny * o, zz];
    // the edge of the step that faces down the stairs: at its start when they climb, at its end when they come down
    const [lo, hi] = rise > 0 ? [a, b] : [b, a];
    const down = rise > 0 ? [-a.tx, -a.ty, 0] : [b.tx, b.ty, 0];
    const nose = 0.06;
    const ln = { ...lo, x: lo.x + (hi.x - lo.x) * Math.min(0.5, nose / ((d1 - d0) || 1)), y: lo.y + (hi.y - lo.y) * Math.min(0.5, nose / ((d1 - d0) || 1)) };
    out.quad(c(ln, half, z), c(ln, -half, z), c(hi, -half, z), c(hi, half, z), tread, UP);
    out.quad(c(lo, half, z), c(lo, -half, z), c(ln, -half, z), c(ln, half, z), nosing, UP);
    out.quad(c(lo, half, z), c(lo, -half, z), c(lo, -half, base), c(lo, half, base), riser, down);
    for (const sg of [1, -1]) out.quad(c(a, sg * half, z), c(b, sg * half, z), c(b, sg * half, base), c(a, sg * half, base), side, [a.nx * sg, a.ny * sg, 0]);
    // the last block's back, where the stairs end high
    if (k === (rise > 0 ? count - 1 : 0)) out.quad(c(hi, half, z), c(hi, -half, z), c(hi, -half, base), c(hi, half, base), riser, [-down[0]!, -down[1]!, 0]);
  }
  for (const o of railSides(hint?.handrail, rise > 0)) buildRail(out, point, total, o * half, lin, C);
  if (hint?.ramp) buildRampStrip(out, point, total, -(rise > 0 ? 1 : -1) * (half + RAMP_W / 2), lin, groundAt, C);
  return count;
}

/** the prism of a bar from `a` to `b` (x, y, z), `w` wide across (the unit `across`) and `h` thick */
function bar(out: Soup, a: readonly number[], b: readonly number[], across: XY, w: number, h: number, rgb: Rgb) {
  const [ox, oy] = [across[0] * w / 2, across[1] * w / 2];
  const p = (q: readonly number[], sx: number, up: number) => [q[0]! + ox * sx, q[1]! + oy * sx, q[2]! + up];
  out.quad(p(a, 1, h), p(a, -1, h), p(b, -1, h), p(b, 1, h), rgb, UP);
  for (const sx of [1, -1]) out.quad(p(a, sx, h), p(b, sx, h), p(b, sx, 0), p(a, sx, 0), rgb, [across[0] * sx, across[1] * sx, 0]);
}

/** a handrail at `offset` metres across the flight: posts at the ends and every POST_M, the rail on top, parallel to the treads */
function buildRail(out: Soup, point: (d: number) => { x: number; y: number; nx: number; ny: number; tx: number; ty: number }, total: number, offset: number, lin: (d: number) => number, C: Palette) {
  const at = (d: number, up: number) => { const q = point(d); return [q.x + q.nx * offset, q.y + q.ny * offset, lin(d) + up]; };
  const across = (d: number): XY => { const q = point(d); return [q.nx, q.ny]; };
  const posts = Math.max(1, Math.round(total / POST_M));
  for (let k = 0; k <= posts; k++) {
    const d = (total * k) / posts, [x, y, z] = at(d, 0) as [number, number, number];
    // a post: two plates crossed
    bar(out, [x, y, z], [x + 0.001, y + 0.001, z + RAIL_H], across(d), 0.06, 0.06, C.railing);
    bar(out, [x, y, z], [x + 0.001, y + 0.001, z + RAIL_H], [point(d).tx, point(d).ty], 0.06, 0.06, C.railing);
    if (k > 0) bar(out, at((total * (k - 1)) / posts, RAIL_H), at(d, RAIL_H), across(d), 0.07, 0.05, C.railing);
  }
}

/** a narrow ramp along the flight, at `offset` metres from its line, rising with it from its foot to its top, standing on the ground */
function buildRampStrip(out: Soup, point: (d: number) => { x: number; y: number; nx: number; ny: number; tx: number; ty: number }, total: number, offset: number, lin: (d: number) => number, groundAt: (x: number, y: number) => number, C: Palette) {
  const parts = Math.max(2, Math.ceil(total / 1.5));
  const edge = (d: number, o: number, up: number) => { const q = point(d); const [x, y] = [q.x + q.nx * (offset + o), q.y + q.ny * (offset + o)]; return [x, y, up]; };
  const surface = scale(C.concrete, 1);
  for (let k = 0; k < parts; k++) {
    const d0 = (total * k) / parts, d1 = (total * (k + 1)) / parts;
    const z0 = lin(d0), z1 = lin(d1);
    const [a, b] = [edge(d0, RAMP_W / 2, z0), edge(d1, RAMP_W / 2, z1)], [c, d] = [edge(d1, -RAMP_W / 2, z1), edge(d0, -RAMP_W / 2, z0)];
    out.quad(a, b, c, d, surface, UP);
    const base = Math.min(groundAt(a[0]!, a[1]!), groundAt(b[0]!, b[1]!), z0, z1) - SKIRT;
    const q = point(d0);
    for (const sg of [1, -1]) {
      const [e0, e1] = sg > 0 ? [a, b] : [d, c];
      out.quad(e0, e1, [e1[0]!, e1[1]!, base], [e0[0]!, e0[1]!, base], scale(surface, 0.8), [q.nx * sg, q.ny * sg, 0]);
    }
  }
}

/** The kerb colour at a distance from the nearest bridge end: the bridge's there, the street's from KERB_TAPER on. */
export const kerbNear = (C: Palette, d: number): Rgb => mix(C.kerb, C.groundKerb, Math.min(1, Math.max(0, d / KERB_TAPER)));

/** the line densified at the street step, with its unit heading at every point */
export function streetLine(line: readonly XY[]): { p: XY[]; s: number[]; t: XY[] } {
  const { p, s } = densify(line, ROAD_STEP);
  const t = p.map((_, i) => {
    const a = p[Math.max(0, i - 1)]!, b = p[Math.min(p.length - 1, i + 1)]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l] as XY;
  });
  return { p, s, t };
}
