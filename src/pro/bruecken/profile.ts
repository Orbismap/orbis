// The height of a bridge's deck along its line. OpenStreetMap has none, so it is worked out from what the bridge has to clear and how steep a
// road may climb:
//  - every stretch over something needs headroom (`needs`, from the base: a road, a railway, a river, open water; a deck of a lower layer);
//  - from there the deck comes down no steeper than its kind allows (a road 5 %, a railway 2.5 %), over the pieces of the whole bridge (a long
//    bridge is mapped in several ways that meet end to end);
//  - an end that meets the road at ground level is an abutment: it may stand a few metres high (the ramp on the road beyond it comes down to
//    the ground), not more, and the deck then climbs from it no steeper than allowed;
//  - between two high ends (a valley) the deck runs straight from one to the other, not down into the valley;
//  - and the result is smoothed into the long curves bridges have.
// What OpenStreetMap says of a bridge beats all that (`ProfilePiece.hint`, the first rule): the headroom its ships need under the middle is held
// even where an abutment would not stand that high, and the height it is mapped with is the deck's height over the ground under the middle, as far as
// the abutments and the grade allow.
// Pure functions in local metres; z is height above sea level as the terrain model gives it.
import type { XY } from './deck';

export type Kind = 'road' | 'path' | 'rail';

/** how steep the deck may climb (rise per metre) */
export const GRADE: Record<Kind, number> = { road: 0.05, path: 0.08, rail: 0.025 };
/** how high an end that meets the ground may stand: the rest is the ramp on the road beyond it (m) */
export const END_RISE: Record<Kind, number> = { road: 7, path: 4.5, rail: 8 };
/** the deck's top over the ground where it rests on it (m) */
export const LIFT_M = 0.12;
/** least clearance of the top over the terrain between the ends (m) */
export const MIN_CLEAR_M = 1.0;
/**
 * A bridge up to this long that meets the ground at both ends crosses water as the street it carries (a city bridge over a river between quay
 * walls): the water's headroom raises it no more than a flat arch, a parabola FLAT_ARCH / 2 of its length high at the middle (m, share).
 */
export const SHORT_BRIDGE_M = 160;
export const FLAT_ARCH = 0.02;
/** headroom asked for a footpath (m, as `features/bruecken3d/under.ts` CLEARANCE.path): under a short bridge, see above */
const PROMENADE_CLR = 2.6;
/** headroom over the deck of a lower bridge (m) */
export const STACK_CLEAR_M = 5.2;

export interface ProfilePiece {
  id: string;
  kind: Kind;
  /** the deck's thickness: the headroom is under it (m) */
  thick: number;
  /** the line, densified, with the length along it and the terrain under every point */
  p: readonly XY[];
  s: readonly number[];
  ground: readonly number[];
  needs: readonly { from: number; to: number; clr: number; on?: 'line' | 'water' }[];
  grounded: readonly [boolean, boolean];
  joins: readonly (readonly { id: string; end: 0 | 1 }[])[];
  /** an end that lies on another deck (a footway running onto a bridge's sidewalk): that deck's height there, which the end takes */
  meets?: readonly [number | undefined, number | undefined];
  /** height of a lower deck under a place (from what was solved before), or undefined */
  below?: (i: number) => number | undefined;
  /** what OpenStreetMap says of the bridge (the hint tiles), taken at the middle of the piece */
  hint?: { /** the deck's top over the ground under the middle (m), a target */ height?: number; /** the headroom under the deck at the middle (m), kept */ clearance?: number };
}

/** the points of a piece at the middle of its length: the one nearest to it, or the two between which it lies exactly (so the hints do not lean to a side) */
export function middleOf(s: readonly number[]): number[] {
  const half = (s[s.length - 1] ?? 0) / 2;
  let best = 0;
  for (let i = 1; i < s.length; i++) if (Math.abs(s[i]! - half) < Math.abs(s[best]! - half) - 1e-9) best = i;
  return s.map((_, i) => i).filter((i) => Math.abs(s[i]! - half) <= Math.abs(s[best]! - half) + 1e-9);
}

/** a small binary heap on numbers */
class Heap {
  private k: number[] = [];
  private v: number[] = [];
  constructor(private max: boolean) {}
  get size() { return this.k.length; }
  private better(a: number, b: number) { return this.max ? this.k[a]! > this.k[b]! : this.k[a]! < this.k[b]!; }
  private swap(a: number, b: number) { [this.k[a], this.k[b]] = [this.k[b]!, this.k[a]!]; [this.v[a], this.v[b]] = [this.v[b]!, this.v[a]!]; }
  push(key: number, val: number) {
    this.k.push(key); this.v.push(val);
    let i = this.k.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (!this.better(i, p)) break; this.swap(i, p); i = p; }
  }
  pop(): [number, number] {
    const top: [number, number] = [this.k[0]!, this.v[0]!];
    const lk = this.k.pop()!, lv = this.v.pop()!;
    if (this.k.length) {
      this.k[0] = lk; this.v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < this.k.length && this.better(l, m)) m = l;
        if (r < this.k.length && this.better(r, m)) m = r;
        if (m === i) break;
        this.swap(i, m); i = m;
      }
    }
    return top;
  }
}

/**
 * The height of the deck's top at every point of every piece, for pieces that hang together (pass all pieces: they are split by their joins here).
 * Pieces that join others not in the list treat that end as open.
 */
export function solveProfiles(pieces: readonly ProfilePiece[]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  if (!pieces.length) return out;
  // nodes: one per point; the ends of pieces that meet are one node
  const base: number[] = [];
  let count = 0;
  for (const pc of pieces) { base.push(count); count += pc.p.length; }
  const parent = Array.from({ length: count }, (_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]!; } return i; };
  const index = new Map(pieces.map((pc, k) => [pc.id, k]));
  const endNode = (k: number, end: 0 | 1) => base[k]! + (end === 0 ? 0 : pieces[k]!.p.length - 1);
  pieces.forEach((pc, k) => {
    for (const end of [0, 1] as const) {
      for (const j of pc.joins[end] ?? []) {
        const o = index.get(j.id);
        if (o === undefined) continue;
        const [a, b] = [find(endNode(k, end)), find(endNode(o, j.end))];
        if (a !== b) parent[a] = b;
      }
    }
  });
  const node = (k: number, i: number) => find(base[k]! + i);

  // per node: the ground, the least height (needs) and the most (abutments)
  const g = new Float64Array(count).fill(NaN);
  const need = new Float64Array(count).fill(-Infinity);
  const cap = new Float64Array(count).fill(Infinity);
  /** the headroom the hints ask for (the deck's top there): held whatever the abutments allow */
  const hard = new Float64Array(count).fill(-Infinity);
  /** the heights the hints name: where the deck should stand (a target, within what the abutments allow) */
  const target: { v: number; z: number; own: number }[] = [];
  const degree = new Int32Array(count);
  /** nodes where the bridge meets the road at ground level: an end that holds, also where two pieces fork from it (a slip road) */
  const onGround = new Set<number>();
  const edges: { a: number; b: number; len: number; grade: number }[] = [];
  pieces.forEach((pc, k) => {
    const n = pc.p.length;
    const total = pc.s[n - 1]!;
    // a short bridge on the ground at both ends: over water no higher than a flat arch over the line between its ends
    const short = pc.grounded[0] && pc.grounded[1] && total <= SHORT_BRIDGE_M;
    const bank = Math.min(pc.ground[0]!, pc.ground[n - 1]!) + LIFT_M;
    const needAt = (s: number, gi: number) => {
      let top = -Infinity;
      for (const r of pc.needs) {
        if (s < r.from - 1e-6 || s > r.to + 1e-6) continue;
        let t = gi + r.clr + pc.thick;
        // a footpath under a short bridge is the promenade on the bank below the street (the terrain model does not see the quay wall)
        if (short && (r.on === 'water' || r.clr <= PROMENADE_CLR)) t = Math.min(t, Math.max(gi + MIN_CLEAR_M, bank + (2 * FLAT_ARCH * s * (total - s)) / (total || 1)));
        top = Math.max(top, t);
      }
      return top;
    };
    for (let i = 0; i < n; i++) {
      const v = node(k, i);
      const gi = pc.ground[i]!;
      g[v] = Number.isNaN(g[v]!) ? gi : Math.max(g[v]!, gi);
      // the least clearance between the ends, reached from a grounded end no steeper than the deck may climb (a footbridge stays a hump, its
      // ends on the ground)
      const fromEnd = Math.min(pc.grounded[0] ? pc.s[i]! : Infinity, pc.grounded[1] ? pc.s[n - 1]! - pc.s[i]! : Infinity);
      let r = gi + Math.min(MIN_CLEAR_M, LIFT_M + GRADE[pc.kind] * fromEnd);
      r = Math.max(r, needAt(pc.s[i]!, gi));
      const low = pc.below?.(i);
      if (low !== undefined) r = Math.max(r, low + STACK_CLEAR_M + pc.thick);
      need[v] = Math.max(need[v]!, r);
      if (i > 0) {
        const len = pc.s[i]! - pc.s[i - 1]!;
        const a = node(k, i - 1);
        if (a !== v) { edges.push({ a, b: v, len, grade: GRADE[pc.kind] }); degree[a] = degree[a]! + 1; degree[v] = degree[v]! + 1; }
      }
    }
    if (pc.hint) {
      for (const m of middleOf(pc.s)) {
        const v = node(k, m);
        if (pc.hint.clearance !== undefined) { hard[v] = Math.max(hard[v]!, pc.ground[m]! + pc.hint.clearance + pc.thick); need[v] = Math.max(need[v]!, hard[v]!); }
        // where nothing holds the piece to an abutment (no ground end reaches it, see `roof`), it is held to the height an abutment at either end could give it
        const own = Math.min(pc.ground[0]! + END_RISE[pc.kind] + GRADE[pc.kind] * pc.s[m]!, pc.ground[n - 1]! + END_RISE[pc.kind] + GRADE[pc.kind] * (pc.s[n - 1]! - pc.s[m]!));
        if (pc.hint.height !== undefined) target.push({ v, z: pc.ground[m]! + pc.hint.height, own });
      }
    }
    for (const end of [0, 1] as const) if (pc.grounded[end]) { const v = node(k, end === 0 ? 0 : n - 1); cap[v] = Math.min(cap[v]!, pc.ground[end === 0 ? 0 : n - 1]! + END_RISE[pc.kind]); onGround.add(v); }
    for (const end of [0, 1] as const) {
      const at = pc.meets?.[end];
      if (at === undefined) continue;
      const v = node(k, end === 0 ? 0 : n - 1);
      need[v] = at; cap[v] = at; g[v] = at - LIFT_M; onGround.add(v);
    }
  });
  const around: { o: number; d: number }[][] = Array.from({ length: count }, () => []);
  for (const e of edges) { around[e.a]!.push({ o: e.b, d: e.len * e.grade }); around[e.b]!.push({ o: e.a, d: e.len * e.grade }); }
  const live = (v: number) => find(v) === v;

  // the roof: no higher than an abutment allows, climbing from it no steeper than allowed
  const roof = Float64Array.from(cap);
  {
    const h = new Heap(false);
    for (let v = 0; v < count; v++) if (live(v) && roof[v]! < Infinity) h.push(roof[v]!, v);
    while (h.size) {
      const [z, v] = h.pop();
      if (z > roof[v]!) continue;
      for (const { o, d } of around[v]!) if (z + d < roof[o]!) { roof[o] = z + d; h.push(roof[o]!, o); }
    }
  }
  // what the hints ask for stands where the abutments would not allow it (headroom for ships), and the deck is raised from there as the grade allows
  if (hard.some((v) => v > -Infinity)) {
    const h = new Heap(true);
    const reach = Float64Array.from(hard);
    for (let v = 0; v < count; v++) if (live(v) && reach[v]! > -Infinity) h.push(reach[v]!, v);
    while (h.size) {
      const [zz, v] = h.pop();
      if (zz < reach[v]!) continue;
      for (const { o, d } of around[v]!) if (zz - d > reach[o]!) { reach[o] = zz - d; h.push(reach[o]!, o); }
    }
    for (let v = 0; v < count; v++) if (live(v)) roof[v] = Math.max(roof[v]!, reach[v]!);
  }
  // the heights the hints name: the deck stands there as far as the abutments allow (and no lower than the needs ask: the tent holds those)
  for (const t of target) if (live(t.v)) need[t.v] = Math.max(need[t.v]!, Math.min(t.z, roof[t.v]! < Infinity ? roof[t.v]! : t.own));
  // the tent: the lowest deck that meets every need and climbs no steeper than allowed (a widest-path search from the highest needs down)
  const tent = Float64Array.from(need);
  {
    const h = new Heap(true);
    for (let v = 0; v < count; v++) if (live(v)) h.push(tent[v]!, v);
    while (h.size) {
      const [z, v] = h.pop();
      if (z < tent[v]!) continue;
      for (const { o, d } of around[v]!) if (z - d > tent[o]!) { tent[o] = z - d; h.push(tent[o]!, o); }
    }
  }
  const z = new Float64Array(count);
  for (let v = 0; v < count; v++) if (live(v)) z[v] = Math.max(Math.min(tent[v]!, roof[v]!), g[v]! + LIFT_M);

  // the ends of the pieces where the bridge ends (an abutment, or the edge of the loaded tiles) hold their height; the joints between pieces take
  // the mean of what is around them, weighted by length (a plain run is then a straight line from end to end, a valley is spanned, not dipped into)
  const ends = new Map<number, { o: number; len: number }[]>();
  pieces.forEach((pc, k) => {
    const [a, b] = [node(k, 0), node(k, pc.p.length - 1)];
    const len = pc.s[pc.s.length - 1]!;
    if (a === b) return;
    (ends.get(a) ?? ends.set(a, []).get(a)!).push({ o: b, len });
    (ends.get(b) ?? ends.set(b, []).get(b)!).push({ o: a, len });
  });
  const chordEnd = new Map<number, number>();
  for (const [v] of ends) chordEnd.set(v, z[v]!);
  const free = [...ends.keys()].filter((v) => ends.get(v)!.length > 1 && !onGround.has(v));
  for (let pass = 0; pass < 300 && free.length; pass++) {
    let move = 0;
    for (const v of free) {
      let sw = 0, sv = 0;
      for (const { o, len } of ends.get(v)!) { const w = 1 / Math.max(1, len); sw += w; sv += w * chordEnd.get(o)!; }
      const nv = Math.max(z[v]!, Math.min(sv / sw, roof[v]!));
      move = Math.max(move, Math.abs(nv - chordEnd.get(v)!));
      chordEnd.set(v, nv);
    }
    if (move < 1e-3) break;
  }
  pieces.forEach((pc, k) => {
    const n = pc.p.length;
    const [a, b] = [node(k, 0), node(k, n - 1)];
    const za = chordEnd.get(a) ?? z[a]!, zb = chordEnd.get(b) ?? z[b]!;
    const len = pc.s[n - 1]! || 1;
    for (let i = 0; i < n; i++) {
      const v = node(k, i);
      const chord = za + ((zb - za) * pc.s[i]!) / len;
      z[v] = Math.max(z[v]!, Math.min(chord, roof[v]!));
    }
  });

  // smoothing: the sharp corners of the tent become curves; the ends of the bridge and the needs hold
  const fixed = new Uint8Array(count);
  for (let v = 0; v < count; v++) if (live(v) && (degree[v]! <= 1 || onGround.has(v))) fixed[v] = 1;
  for (let pass = 0; pass < 2; pass++) {
    const next = Float64Array.from(z);
    for (let v = 0; v < count; v++) {
      if (!live(v) || fixed[v]) continue;
      const nb = around[v]!;
      if (!nb.length) continue;
      let sum = 2 * z[v]!;
      for (const { o } of nb) sum += z[o]!;
      next[v] = sum / (2 + nb.length);
    }
    for (let v = 0; v < count; v++) if (live(v) && !fixed[v]) z[v] = Math.min(roof[v]!, Math.max(next[v]!, need[v]!));
  }

  // The grades eased into vertical curves, along chains of pieces that meet two at a joint (a bridge mapped in several ways is one curve, not a
  // kink at every joint); a joint where more meet, or that rests on the ground, holds. Eased a few times, each time held over the needs: the
  // corner at a need turns into a curve over it instead of a kink where the curve is cut off.
  const atNode = new Map<number, { k: number; end: 0 | 1 }[]>();
  pieces.forEach((pc, k) => { for (const end of [0, 1] as const) { const v = node(k, end === 0 ? 0 : pc.p.length - 1); (atNode.get(v) ?? atNode.set(v, []).get(v)!).push({ k, end }); } });
  const through = (v: number) => atNode.get(v)!.length === 2 && !onGround.has(v);
  const taken = new Uint8Array(pieces.length);
  for (let k0 = 0; k0 < pieces.length; k0++) {
    if (taken[k0]) continue;
    // walk to the start of the chain, then along it
    let k = k0, back: 0 | 1 = 0;
    for (let guard = 0; guard < pieces.length; guard++) {
      const v = node(k, back === 0 ? 0 : pieces[k]!.p.length - 1);
      if (!through(v)) break;
      const o = atNode.get(v)!.find((e) => e.k !== k);
      if (!o || o.k === k0) break;
      k = o.k;
      back = o.end === 0 ? 1 : 0;
    }
    const chain: { k: number; rev: boolean }[] = [];
    let rev = back === 1;
    for (let guard = 0; guard <= pieces.length; guard++) {
      if (taken[k]) break;
      taken[k] = 1;
      chain.push({ k, rev });
      const pc = pieces[k]!;
      const v = node(k, rev ? 0 : pc.p.length - 1);
      if (!through(v)) break;
      const o = atNode.get(v)!.find((e) => e.k !== k);
      if (!o) break;
      k = o.k;
      rev = o.end === 1;
    }
    const ids: number[] = [], ss: number[] = [];
    for (const { k: c, rev: r } of chain) {
      const pc = pieces[c]!;
      const n = pc.p.length, len = pc.s[n - 1]!;
      const off = ss.length ? ss[ss.length - 1]! : 0;
      for (let j = ids.length ? 1 : 0; j < n; j++) {
        const i = r ? n - 1 - j : j;
        ids.push(node(c, i));
        ss.push(off + (r ? len - pc.s[i]! : pc.s[i]!));
      }
    }
    const eased = easeCurves(lifted(ids.map((v) => z[v]!), ss, CHAIN_CURVE_M), ss, CHAIN_CURVE_M);
    ids.forEach((v, j) => { z[v] = Math.min(roof[v]!, Math.max(eased[j]!, need[v]!)); });
  }
  pieces.forEach((pc, k) => out.set(pc.id, pc.p.map((_, i) => z[node(k, i)]!)));
  return out;
}

/** metres each side of a point whose ground is read together: a lone tree or a stray pixel of the terrain model does not lift a deck */
export const GROUND_SPAN_M = 12;
/** length of the vertical curves the grades are eased into (m) */
export const VERTICAL_CURVE_M = 90;
/** the curves along a chain of pieces, raised over the needs first (shorter: the raising steepens the climb out of a ground end) */
const CHAIN_CURVE_M = 50;

/** The ground under a line read steadily: the median of the ground within GROUND_SPAN_M each side (less near the ends, which keep their own). */
export function steadyGround(ground: readonly number[], s: readonly number[]): number[] {
  const total = s[s.length - 1] ?? 0;
  return ground.map((_, i) => {
    const half = Math.min(GROUND_SPAN_M, s[i]!, total - s[i]!);
    const near: number[] = [];
    for (let k = i; k >= 0 && s[i]! - s[k]! <= half; k--) near.push(ground[k]!);
    for (let k = i + 1; k < ground.length && s[k]! - s[i]! <= half; k++) near.push(ground[k]!);
    near.sort((a, b) => a - b);
    return near[near.length >> 1]!;
  });
}

/**
 * A profile raised to the highest of it within half a curve's length each side (less toward the ends, which keep their own): eased afterwards
 * it lies over the profile everywhere, so a corner at a need becomes a curve over it, not a kink where the curve would dip under it.
 */
export function lifted(z: readonly number[], s: readonly number[], span = VERTICAL_CURVE_M): number[] {
  const n = z.length;
  const total = s[n - 1] ?? 0;
  return z.map((_, i) => {
    // half as far toward an end: the climb out of a ground end keeps its grade
    const half = Math.min(span / 2, s[i]! / 2, (total - s[i]!) / 2);
    let m = z[i]!;
    for (let k = i - 1; k >= 0 && s[i]! - s[k]! <= half; k--) m = Math.max(m, z[k]!);
    for (let k = i + 1; k < n && s[k]! - s[i]! <= half; k++) m = Math.max(m, z[k]!);
    return m;
  });
}

/**
 * A profile eased into vertical curves: every height a weighted mean (a tent of weights) over a window of `span` metres that shrinks toward the
 * ends, so the ends stay where they are and a straight grade stays straight.
 */
export function easeCurves(z: readonly number[], s: readonly number[], span = VERTICAL_CURVE_M): number[] {
  const n = z.length;
  const total = s[n - 1] ?? 0;
  let lo = 0;
  return z.map((_, i) => {
    const half = Math.min(span / 2, s[i]!, total - s[i]!);
    if (half <= 0) return z[i]!;
    while (s[i]! - s[lo]! >= half) lo++;
    let sum = 0, weight = 0;
    for (let k = lo; k < n && s[k]! - s[i]! < half; k++) {
      const w = half - Math.abs(s[k]! - s[i]!);
      sum += z[k]! * w;
      weight += w;
    }
    return weight > 0 ? sum / weight : z[i]!;
  });
}

/** Most a line turns between two points before it is rounded (radians) */
const ROUND_TURN = (3 * Math.PI) / 180;
/** most pieces a corner is split into */
const ROUND_MAX = 24;
/** how far from a corner the rounding reaches along each side at most (m) */
export const FILLET_M = 60;

/**
 * A line with its corners rounded. Every corner where the line turns by more than 3 degrees is replaced by a curve (a quadratic one through the
 * corner) that starts and ends on the two sides, half the shorter side away at most (and FILLET_M at most), split into pieces that turn 3 degrees each.
 * Only the corner is touched: a long straight stretch between two corners stays straight, whatever its neighbours do (a curve through the whole
 * stretch would swing out to the side by tens of metres on a bridge mapped with a point every few hundred metres). The ends stay where they are.
 */
export function roundLine(pts: readonly XY[]): XY[] {
  const n = pts.length;
  if (n < 3) return pts.slice();
  const out: XY[] = [pts[0]!];
  for (let i = 1; i < n - 1; i++) {
    const a = pts[i - 1]!, p = pts[i]!, b = pts[i + 1]!;
    const da = Math.hypot(p[0] - a[0], p[1] - a[1]), db = Math.hypot(b[0] - p[0], b[1] - p[1]);
    if (da < 1e-6 || db < 1e-6) { out.push(p); continue; }
    const u: XY = [(p[0] - a[0]) / da, (p[1] - a[1]) / da], v: XY = [(b[0] - p[0]) / db, (b[1] - p[1]) / db];
    const turn = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1])));
    if (turn < ROUND_TURN) { out.push(p); continue; }
    const r = Math.min(da, db) / 2 > FILLET_M ? FILLET_M : Math.min(da, db) / 2;
    const s: XY = [p[0] - u[0] * r, p[1] - u[1] * r], e: XY = [p[0] + v[0] * r, p[1] + v[1] * r];
    const parts = Math.min(ROUND_MAX, Math.ceil(turn / ROUND_TURN));
    out.push(s);
    for (let k = 1; k < parts; k++) {
      const t = k / parts, w = 1 - t;
      out.push([w * w * s[0] + 2 * w * t * p[0] + t * t * e[0], w * w * s[1] + 2 * w * t * p[1] + t * t * e[1]]);
    }
    out.push(e);
  }
  out.push(pts[n - 1]!);
  return out;
}
