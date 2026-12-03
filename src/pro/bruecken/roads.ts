// The steps of the street network as real stairs, and the lifts the ends of the steps stand on (the ramp up to a bridge end, or the link between two).
// The roads themselves are not built here any more: the roads at ground level are lines of the map on the shaped terrain, the roads on the decks and
// ramps are lines with a height profile (`lines.ts`).
// Pure functions in local metres (x east, y north, z up, z = height above sea level as the terrain model gives it); no three.js, no map.
import type { StepHints } from '../../ext/types';
import { densify, Soup, type Palette, type Rgb, type XY } from './deck';

/** the top of a footway's surface over the ground: the foot of a flight of steps stands this high */
export const PATH_TOP = 0.07;
/** a step is this high (m) */
const RISER = 0.16;
/** the edge of a step reaches this far into the ground (m): no gap where the terrain is a little higher than read */
const SKIRT = 0.35;

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scale = (c: Rgb, k: number): Rgb => [c[0] * k, c[1] * k, c[2] * k];
const UP = [0, 0, 1];

/**
 * A raised line a road follows: the ramp up to a bridge end (or the link between two). Where a road runs along it (within its half width, the same
 * way), the road's top is the lift's.
 */
export interface Lift { p: readonly XY[]; z: readonly number[]; half: number }

interface LiftPoint { x: number; y: number; z: number; slope: number; tx: number; ty: number; half: number; lift: number; reach: number }

/** The lifts in a grid: the height a road or the foot of a flight of steps has where one runs. */
export class LiftIndex {
  private cells = new Map<string, LiftPoint[]>();
  private readonly size = 16;
  private reach = 0;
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

  /** The top of a lift at a place for a road heading (tx, ty) there, undefined where none runs. */
  at(x: number, y: number, tx: number, ty: number): number | undefined {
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
    }
    return best;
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

/** how many treads a flight has: the hint tiles' count, else one per riser */
function stepCountOf(rise: number, hint?: StepHints): number {
  return hint?.stepCount && hint.stepCount >= 2 ? Math.min(400, Math.round(hint.stepCount)) : Math.max(2, Math.min(400, Math.round(Math.abs(rise) / RISER)));
}

/**
 * The profile of the dashes on a flight of steps (the flat layer `net.steps` as a twin with a height profile): the line of the flight at the height of its
 * treads, which stand a little over the straight slope between the two ends (the mean of the tread tops over a step is half a riser above it). Null where the
 * flight is not built (`buildSteps` builds nothing for a rise under two risers, or a line under 0.8 m).
 */
export function stairProfile(line: readonly XY[], from0: number, to0: number, hint?: StepHints): { p: XY[]; z: number[] } | null {
  const p = line.slice();
  const s = [0];
  for (let i = 1; i < p.length; i++) s.push(s[i - 1]! + Math.hypot(p[i]![0] - p[i - 1]![0], p[i]![1] - p[i - 1]![1]));
  const total = s[s.length - 1] ?? 0;
  const [from, to] = inclined(from0, to0, hint?.incline);
  const rise = to - from;
  if (p.length < 2 || Math.abs(rise) < 2 * RISER || total < 0.8) return null;
  const tread = Math.abs(rise) / stepCountOf(rise, hint) / 2;
  return { p, z: s.map((d) => from + (rise * d) / total + tread) };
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
    // nearly level: the flat footway of the map is the way, nothing is built
    return 0;
  }
  const count = stepCountOf(rise, hint);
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
