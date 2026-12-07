// The way onto a bridge that is much wider than the road or footway leading to it: instead of the deck's end standing as a wide edge against a narrow way, the
// ground widens to it. A low surface beside the way, as wide as the deck at its end, curving in to the way's own width a few metres out.
// Pure functions in local metres (x east, y north, z up); no three.js, no map.
import type { Rgb, Soup, XY } from './deck';

/** a way leading to a bridge end: its line and the half width of what is built for it (with its kerb) */
export interface Way { p: readonly XY[]; half: number }
/** a bridge end: its place, the direction away from the deck, the deck's half widths there (left and right seen outwards; null: another deck lies there), its height */
export interface DeckEnd { at: XY; out: XY; left: number | null; right: number | null; z: number }

/** a way starts at a deck end within this (m) and leaves it this straight on (cosine) */
const MEET_M = 2;
const ONWARD = 0.6;
/** the deck is this much wider than the way on a side before the way is widened (m) */
const WIDER_M = 2;
/** the length of the widening: this per metre of difference, within these bounds (m) */
const PER_M = 0.9;
const MIN_M = 6;
const MAX_M = 16;
/** a deck end higher than this over the ground gets none: it would stand as a block in the air (m) */
const HIGH_M = 2.5;
/** the surface lies this far under the way's top (the way, its kerb and junctions lie on it), its edge reaches this far into the ground (m) */
const UNDER_M = 0.06;
const SKIRT = 0.35;
const STEP_M = 1.5;

const dist = (a: XY, b: XY) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const unit = (x: number, y: number): XY => { const l = Math.hypot(x, y) || 1; return [x / l, y / l]; };

/** the way that goes on from a deck end (the widest, if several do), as a line from the end outwards, followed through the ways that go straight on from it */
export function onward(end: DeckEnd, ways: readonly Way[], length: number): Way | null {
  const used = new Set<Way>();
  let at = end.at, dir = end.out, half = 0, run = 0;
  const p: XY[] = [end.at];
  while (run < length) {
    let best: { w: Way; line: XY[] } | undefined;
    for (const w of ways) {
      if (used.has(w) || w.p.length < 2) continue;
      for (const line of [w.p.slice(), w.p.slice().reverse()]) {
        if (dist(line[0]!, at) > MEET_M) continue;
        const far = line.find((q) => dist(line[0]!, q) >= 3) ?? line[line.length - 1]!;
        const d = unit(far[0] - line[0]![0], far[1] - line[0]![1]);
        if (d[0] * dir[0] + d[1] * dir[1] >= ONWARD && (!best || w.half > best.w.half)) best = { w, line };
      }
    }
    if (!best) break;
    used.add(best.w);
    half ||= best.w.half;
    for (const q of best.line.slice(1)) {
      const d = dist(at, q);
      if (d < 1e-6) continue;
      dir = unit(q[0] - at[0], q[1] - at[1]);
      run += d;
      p.push(q);
      at = q;
      if (run >= length) break;
    }
  }
  return p.length > 1 ? { p, half } : null;
}

/** Builds the widening at one deck end; false where there is none (no way goes on, the deck is no wider, or its end stands high). */
export function buildApron(out: Soup, end: DeckEnd, ways: readonly Way[], topAt: (x: number, y: number) => number, ground: (x: number, y: number) => number, rgb: Rgb): boolean {
  if (end.z - ground(end.at[0], end.at[1]) > HIGH_M) return false;
  const first = onward(end, ways, MAX_M);
  if (!first) return false;
  const extra = [end.left, end.right].map((w) => (w === null || w - first.half < WIDER_M ? 0 : w - first.half));
  if (!extra[0] && !extra[1]) return false;
  const length = Math.max(MIN_M, Math.min(MAX_M, PER_M * Math.max(extra[0]!, extra[1]!)));
  /** the place and direction `s` metres out along the way, straight on where it is shorter */
  const along = (s: number): { q: XY; d: XY } => {
    let left = s;
    for (let i = 0; i + 1 < first.p.length; i++) {
      const a = first.p[i]!, b = first.p[i + 1]!, l = dist(a, b);
      if (left <= l || i + 2 === first.p.length) { const d = unit(b[0] - a[0], b[1] - a[1]); return { q: [a[0] + d[0] * left, a[1] + d[1] * left], d }; }
      left -= l;
    }
    return { q: end.at, d: end.out };
  };
  const n = Math.max(2, Math.ceil(length / STEP_M));
  const rows = Array.from({ length: n + 1 }, (_, k) => {
    const t = k / n;
    const { q, d } = along(length * t);
    // at the deck's end the cut is the deck's own, further out across the way
    const dir = unit(end.out[0] * (1 - t) + d[0] * t, end.out[1] * (1 - t) + d[1] * t);
    const z = (k === 0 ? end.z : end.z + (topAt(q[0], q[1]) - end.z) * Math.min(1, t * 2)) - UNDER_M;
    const widths = extra.map((e) => first.half + e * (1 - t) ** 2);
    return [1, -1].map((side, j) => {
      const x = q[0] - dir[1] * widths[j]! * side, y = q[1] + dir[0] * widths[j]! * side;
      return [x, y, k === 0 ? z : Math.max(z, ground(x, y) + 0.04)];
    }) as [number[], number[]];
  });
  const wall: Rgb = [rgb[0] * 0.7, rgb[1] * 0.7, rgb[2] * 0.7];
  for (let k = 0; k < n; k++) {
    const [l0, r0] = rows[k]!, [l1, r1] = rows[k + 1]!;
    out.quad(l0, r0, r1, l1, rgb, [0, 0, 1]);
    for (const [a, b, side] of [[l0, l1, 1], [r0, r1, -1]] as const) {
      if (!extra[side > 0 ? 0 : 1]) continue;
      const d = unit(b[0]! - a[0]!, b[1]! - a[1]!);
      out.quad(a, b, [b[0]!, b[1]!, Math.min(ground(b[0]!, b[1]!), b[2]!) - SKIRT], [a[0]!, a[1]!, Math.min(ground(a[0]!, a[1]!), a[2]!) - SKIRT], wall, [-d[1] * side, d[0] * side, 0]);
    }
  }
  return true;
}
