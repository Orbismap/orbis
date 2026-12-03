// The forms of bridges (Phase 5): what `bridge:structure` and `bridge:support` of the hint tiles say a bridge looks like. A beam bridge is the deck alone
// (deck.ts); this file adds the structure that makes the other forms read from afar: arches under the deck, steel trusses along its edges, pylons with
// main cables or stays. Pure, in local metres like deck.ts; what is built stays light (thin tubes of three or four sides, a handful of ribs), and only from
// zoom FORMS_ZOOM on (the scene is built without forms below it, `SceneInput.forms`).
//
// The plan (`planForm`) is separate from the mesh (`buildForm`): the plan is the numbers (where arches spring, where pylons stand, the ends of every cable
// and truss member), the mesh is only what is made of them.
import { DEFAULT_PALETTE, sideNormals, Soup, THICKNESS, type BridgeKind, type Palette, type Rgb, type XY } from './deck';

/** forms are built from this map zoom on (the build is repeated when the view crosses it) */
export const FORMS_ZOOM = 15.5;
/** and kept until the zoom falls under this (so the build does not flip back and forth at the border) */
export const FORMS_ZOOM_OFF = 15.3;

export type Form = 'beam' | 'arch' | 'truss' | 'suspension' | 'simple-suspension' | 'cable-stayed';

/** the values of `bridge:structure` that are known, and the form each is built as (what is not drawn differently from a beam is a beam) */
const STRUCTURES: Readonly<Record<string, Form>> = {
  arch: 'arch', 'tied-arch': 'arch', truss: 'truss', suspension: 'suspension', 'simple-suspension': 'simple-suspension', 'cable-stayed': 'cable-stayed',
  beam: 'beam', humpback: 'beam', floating: 'beam', cantilever: 'beam', 'simple-brace': 'beam', movable: 'beam',
};

const words = (v: string | undefined) => (v ?? '').toLowerCase().split(';').map((w) => w.trim().replace(/[_ ]+/g, '-')).filter(Boolean);

/**
 * The form of a bridge from its hints. A value may be several (`arch;beam`): the first one that is known counts; nothing known, or nothing said, is a beam.
 * `pylon`: `bridge:support` names pylons (a cable-stayed bridge may then have more than the two at its main span).
 */
export function bridgeForm(structure?: string, support?: string): { form: Form; pylon: boolean } {
  const form = words(structure).map((w) => STRUCTURES[w]).find((f) => f !== undefined) ?? 'beam';
  return { form, pylon: words(support).includes('pylon') };
}

/** a point in local metres */
export type V3 = [number, number, number];
/** a member of a structure: a straight tube from `a` to `b`, `r` thick */
export interface Seg { a: V3; b: V3; r: number; sides: 3 | 4; mat: 'cable' | 'steel' }
/** an arch under the deck: the span it fills (m along the piece), the height it springs at, how high it rises, how thick the ring is */
export interface Arch { from: number; to: number; spring: number; rise: number; ring: number; closed: boolean }
/** a pylon: where it stands (m along), the height of its top over the deck, the places of its legs (foot, top) */
export interface Pylon { at: number; height: number; legs: { foot: V3; top: V3 }[]; /** the deck's top there */ deck: number }

/** what the form needs of a piece (the solved `Piece` gives all of it) */
export interface FormInput {
  p: readonly XY[];
  s: readonly number[];
  /** the top of the deck and the ground under it, at every point */
  z: readonly number[];
  ground: readonly number[];
  left: readonly number[];
  right: readonly number[];
  wallL: readonly boolean[];
  wallR: readonly boolean[];
  kind: BridgeKind;
  /** where piers stand (m along) */
  stations: readonly number[];
  /** stretches of the line over water (m along) */
  water?: readonly { from: number; to: number }[];
  structure?: string;
  support?: string;
  pal?: Palette;
}

export interface FormPlan {
  form: Form;
  arches: Arch[];
  trusses: Seg[];
  pylons: Pylon[];
  cables: Seg[];
}

/** the smallest piece that gets a form (m) */
const MIN_LENGTH_M = 16;
/** the least rise of an arch: under this the deck is too low over the ground for one (m) */
const MIN_RISE_M = 2;
/** a span shorter than this has a closed spandrel (a wall between ring and deck), a longer one columns on its ribs (m) */
const CLOSED_SPAN_M = 22;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const scale = (c: Rgb, k: number): Rgb => [c[0] * k, c[1] * k, c[2] * k];

type Along = ReturnType<typeof along>;
/** the line of a piece as functions of the distance along it */
function along(input: FormInput) {
  const { p, s } = input;
  const nm = sideNormals(p);
  const n = p.length;
  const find = (d: number) => {
    let lo = 0, hi = n - 2, i = 0;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (s[m]! <= d) { i = m; lo = m + 1; } else hi = m - 1; }
    i = Math.min(Math.max(i, 0), n - 2);
    return { i, t: clamp((d - s[i]!) / ((s[i + 1]! - s[i]!) || 1), 0, 1) };
  };
  const mix = (get: (i: number) => number, i: number, t: number) => get(i) + (get(i + 1) - get(i)) * t;
  return {
    top: (d: number) => { const { i, t } = find(d); return mix((k) => input.z[k]!, i, t); },
    ground: (d: number) => { const { i, t } = find(d); return mix((k) => input.ground[k]!, i, t); },
    /** the heading (unit) */
    tangent: (d: number): XY => { const { i } = find(d); const dx = p[i + 1]![0] - p[i]![0], dy = p[i + 1]![1] - p[i]![1]; const l = Math.hypot(dx, dy) || 1; return [dx / l, dy / l]; },
    /** the point at `d` along, `off` to the left of the line (on the miter normal, as the deck is built) and `z` high */
    at: (d: number, off: number, z: number): V3 => {
      const { i, t } = find(d);
      return [mix((k) => p[k]![0], i, t) + mix((k) => nm[k]![0], i, t) * off, mix((k) => p[k]![1], i, t) + mix((k) => nm[k]![1], i, t) * off, z];
    },
    /** the offset of the deck's edge on a side (+1 left, -1 right) plus `extra` metres out */
    edge: (d: number, side: 1 | -1, extra = 0): number => {
      const { i, t } = find(d);
      const half = mix((k) => (side > 0 ? input.left[k]! : input.right[k]!), i, t);
      const k = Math.hypot(mix((q) => nm[q]![0], i, t), mix((q) => nm[q]![1], i, t)) || 1;
      return side * (half + extra / k);
    },
    /** whether the deck has an edge of its own (a parapet) on a side for the whole stretch */
    own: (from: number, to: number, side: 1 | -1) => {
      const wall = side > 0 ? input.wallL : input.wallR;
      return s.every((d, i) => d < from - 3 || d > to + 3 || wall[i]);
    },
  };
}

/** the places a span ends at: the start, the piers, the end of the piece */
const anchors = (total: number, stations: readonly number[]) => [0, ...[...stations].sort((a, b) => a - b).filter((d) => d > 0 && d < total), total];

// -- arches ---------------------------------------------------------------------------------------------------------------------------------

/** how far an arch springs away from the axis of a pier (m): the pier's own width */
const SPRING_INSET_M = 1.1;
/** the pieces the intrados is cut into */
export const ARCH_STEPS = 8;
/** the shape of the arch: the intrados at `w` (-1 to 1 over the span) lies `bow(w)` of the rise over the spring */
const bow = (w: number) => 1 - w * w;

/**
 * The arches under a deck: one per span between two supports, springing from the faces of the piers (or the ends), as high over the ground as the deck leaves
 * room for, the crown just under the slab. A span that is too low over the ground for an arch of two metres' rise, or whose ground would cut into the
 * ring, has none. Short spans have a closed spandrel (a wall between the ring and the deck on the sides), long ones columns.
 */
export function planArches(input: FormInput): Arch[] {
  const a = along(input);
  const total = input.s[input.s.length - 1]!;
  const A = anchors(total, input.stations);
  const thick = THICKNESS[input.kind];
  const out: Arch[] = [];
  for (let k = 0; k < A.length - 1; k++) {
    const from = A[k]! + (k === 0 ? 0 : SPRING_INSET_M), to = A[k + 1]! - (k === A.length - 2 ? 0 : SPRING_INSET_M);
    const span = to - from;
    if (span < 8) continue;
    const ring = clamp(0.5 + span * 0.015, 0.6, 2.2);
    const spring = Math.max(a.ground(from), a.ground(to)) + 0.4;
    // the crown at most so high that the ring stays under the slab all along the span
    let rise = span * 0.3;
    for (let i = 0; i <= ARCH_STEPS; i++) {
      const room = bow((2 * i) / ARCH_STEPS - 1);
      if (room < 0.05) continue;
      rise = Math.min(rise, (a.top(from + (i / ARCH_STEPS) * span) - thick - 0.05 - ring - spring) / room);
    }
    // a deck that stands on the ground at its end has no room for an arch there
    if (rise < MIN_RISE_M || rise < span * 0.04) continue;
    // the ground must not cut into the ring (the water is the lowest ground there is: the terrain model is the surface)
    let buried = false;
    for (let i = 1; i < ARCH_STEPS; i++) if (spring + rise * bow((2 * i) / ARCH_STEPS - 1) < a.ground(from + (i / ARCH_STEPS) * span) - 0.3) buried = true;
    if (buried) continue;
    out.push({ from, to, spring, rise, ring, closed: span < CLOSED_SPAN_M });
  }
  return out;
}

/** the intrados of an arch at `i` of ARCH_STEPS: how far along (m) and how high */
export const archAt = (arch: Arch, i: number): { d: number; z: number } => ({ d: arch.from + (i / ARCH_STEPS) * (arch.to - arch.from), z: arch.spring + arch.rise * bow((2 * i) / ARCH_STEPS - 1) });

// -- trusses --------------------------------------------------------------------------------------------------------------------------------

/** the height of a truss over the deck by the span it carries (m): about an eighth of it, between these */
export const trussHeight = (span: number) => clamp(span / 8, 3, 12);

/**
 * The steel trusses along the two edges of a deck (where the deck has an edge of its own): a bottom chord along the edge, a top chord over it, a post at every
 * panel point and a diagonal in every panel, one truss per span between the supports. The parapet stays inside them.
 */
export function planTruss(input: FormInput): Seg[] {
  const a = along(input);
  const total = input.s[input.s.length - 1]!;
  const A = anchors(total, input.stations);
  const out: Seg[] = [];
  for (let k = 0; k < A.length - 1; k++) {
    const [from, to] = [A[k]!, A[k + 1]!];
    const span = to - from;
    if (span < 12) continue;
    const h = trussHeight(span);
    const n = Math.max(2, Math.round(span / h));
    const rc = clamp(h * 0.045, 0.25, 0.55), rd = rc * 0.7;
    for (const side of [1, -1] as const) {
      if (!a.own(from, to, side)) continue;
      const foot = (d: number): V3 => a.at(d, a.edge(d, side, 0.3), a.top(d) - 0.2);
      const head = (d: number): V3 => { const f = foot(d); return [f[0], f[1], a.top(d) + h]; };
      for (let j = 0; j < n; j++) {
        const [d0, d1] = [from + (span * j) / n, from + (span * (j + 1)) / n];
        out.push({ a: foot(d0), b: foot(d1), r: rc, sides: 4, mat: 'steel' });
        out.push({ a: head(d0), b: head(d1), r: rc, sides: 4, mat: 'steel' });
        out.push(j % 2 === 0 ? { a: foot(d0), b: head(d1), r: rd, sides: 3, mat: 'steel' } : { a: head(d0), b: foot(d1), r: rd, sides: 3, mat: 'steel' });
        out.push({ a: foot(d0), b: head(d0), r: rd, sides: 3, mat: 'steel' });
      }
      out.push({ a: foot(to), b: head(to), r: rd, sides: 3, mat: 'steel' });
    }
  }
  return out;
}

// -- pylons and cables ----------------------------------------------------------------------------------------------------------------------

/** the main span: the longest of the spans between the supports, a span over water counting as longer (m along) */
export function mainSpan(total: number, stations: readonly number[], water: readonly { from: number; to: number }[] = []): { from: number; to: number } {
  const A = anchors(total, stations);
  let best = { from: 0, to: total }, bestScore = -Infinity;
  for (let k = 0; k < A.length - 1; k++) {
    const [from, to] = [A[k]!, A[k + 1]!];
    const wet = water.reduce((m, w) => m + Math.max(0, Math.min(to, w.to) - Math.max(from, w.from)), 0);
    const score = to - from + 0.5 * wet;
    if (score > bestScore + 1e-9) { bestScore = score; best = { from, to }; }
  }
  return best;
}

/**
 * Where the pylons stand: at the ends of the main span (the piers nearest the longest, wettest span). A suspension bridge without such piers gets its two towers
 * a seventh of the length in from its ends; a cable-stayed one without piers a single pylon in the middle. With `support=pylon` a cable-stayed bridge has a pylon
 * at every pier that bounds a span of at least 0.6 of the main one (a bridge of many pylons). A footbridge on cables (`simple-suspension`) has its two small
 * towers at its ends. `height` is that of the tops over the deck.
 */
export function planPylons(form: Form, total: number, stations: readonly number[], water: readonly { from: number; to: number }[] = [], pylonHint = false): { at: number[]; height: number } {
  if (form === 'simple-suspension') {
    const e = Math.min(2.5, total * 0.1);
    return { at: [e, total - e], height: clamp(total * 0.1, 3.5, 12) };
  }
  const main = mainSpan(total, stations, water);
  const inner = (d: number) => d > 1 && d < total - 1;
  let at = [main.from, main.to].filter(inner);
  if (form === 'cable-stayed' && pylonHint) {
    const A = anchors(total, stations);
    const long = 0.6 * (main.to - main.from);
    const extra = A.filter((d, k) => inner(d) && ((k > 0 && d - A[k - 1]! >= long) || (k < A.length - 1 && A[k + 1]! - d >= long)));
    at = [...new Set([...at, ...extra])].sort((x, y) => x - y);
  }
  if (form === 'suspension' && at.length < 2) at = [total / 7, total - total / 7];
  if (form === 'cable-stayed' && !at.length) at = [total / 2];
  const len = form === 'suspension' ? (at.length > 1 ? at[at.length - 1]! - at[0]! : total) : main.to - main.from;
  return { at, height: form === 'suspension' ? clamp(len * 0.14, 8, 140) : clamp(len * 0.22, 8, 120) };
}

const cable = (a: V3, b: V3, r: number): Seg => ({ a, b, r, sides: 3, mat: 'cable' });
const legHalf = (h: number) => clamp(0.3 + h * 0.012, 0.35, 2);

/**
 * The pylons of a suspension, cable-stayed or footbridge-on-cables piece and its cables. A pylon is two legs just outside the deck's edges (one if the deck has only
 * one edge of its own), joined by cross beams. Suspension: a main cable on each side in a parabola between two pylon tops (down to a couple of metres over the deck at
 * mid span), hangers every few metres, the back stay straight from the outer pylon top to the deck's end. Cable-stayed: stays from the pylon to the deck's edge every
 * 8 to 16 m, the farther ones higher on the pylon, to both sides of it.
 */
export function planCables(input: FormInput, form: Form): { pylons: Pylon[]; cables: Seg[] } {
  const a = along(input);
  const total = input.s[input.s.length - 1]!;
  const { at, height } = planPylons(form, total, input.stations, input.water ?? [], bridgeForm(input.structure, input.support).pylon);
  const A = anchors(total, input.stations);
  const pylons: Pylon[] = [];
  const cables: Seg[] = [];
  const sides = ([1, -1] as const).filter((sd) => a.own(0, total, sd));
  if (!sides.length || !at.length) return { pylons, cables };
  // the plane of the cables and the pylon legs: just outside the edge
  const out = (d: number, sd: 1 | -1) => a.edge(d, sd, legHalf(height) + 0.3);
  const deckPoint = (d: number, sd: 1 | -1, lift: number): V3 => a.at(d, out(d, sd), a.top(d) + lift);
  const topOf = (d: number, sd: 1 | -1): V3 => deckPoint(d, sd, height);
  for (const d of at) {
    const deck = a.top(d);
    pylons.push({ at: d, height, deck, legs: sides.map((sd) => ({ foot: a.at(d, out(d, sd), Math.min(a.ground(d), deck) - 0.8), top: topOf(d, sd) })) });
  }
  const small = form === 'simple-suspension';
  const rCab = clamp((at[at.length - 1]! - at[0]!) * 0.002, 0.12, 0.7);

  if (form === 'suspension' || form === 'simple-suspension') {
    const low = Math.min(small ? 1.1 : 1.8, height * 0.5);
    for (const sd of sides) {
      for (let k = 0; k < at.length - 1; k++) {
        const [d0, d1] = [at[k]!, at[k + 1]!];
        const [t0, t1] = [topOf(d0, sd), topOf(d1, sd)];
        const len = d1 - d0;
        // the cable's height at `d`: a parabola from one top to the other, `low` over the deck at the middle
        const cableZ = (d: number) => {
          const w = (2 * (d - d0)) / len - 1;
          const zlow = a.top(d) + low;
          return zlow + (t0[2] + (t1[2] - t0[2]) * ((d - d0) / len) - zlow) * w * w;
        };
        const N = small ? 8 : 12;
        let prev = t0;
        for (let i = 1; i <= N; i++) {
          const d = d0 + (len * i) / N;
          const q = a.at(d, out(d, sd), 0);
          const here: V3 = i === N ? t1 : [q[0], q[1], cableZ(d)];
          cables.push(cable(prev, here, rCab));
          prev = here;
        }
        const step = clamp(len / 24, small ? 3 : 6, 25);
        for (let d = d0 + step; d < d1 - step * 0.6; d += step) {
          const base = deckPoint(d, sd, 0.1);
          cables.push(cable(base, [base[0], base[1], cableZ(d)], rCab * 0.4));
        }
      }
      if (!small) {
        const first = at[0]!, last = at[at.length - 1]!;
        if (first > 8) cables.push(cable(topOf(first, sd), deckPoint(0, sd, 1), rCab));
        if (total - last > 8) cables.push(cable(topOf(last, sd), deckPoint(total, sd, 1), rCab));
      }
    }
  } else {
    for (const d of at) {
      const k = A.findIndex((v) => Math.abs(v - d) < 1e-6);
      // the room on either side: the span next to the pylon, or the way to the deck's end where it does not stand at a pier
      const room = { before: k > 0 ? d - A[k - 1]! : d, after: k >= 0 && k < A.length - 1 ? A[k + 1]! - d : total - d };
      for (const dir of [-1, 1] as const) {
        const reach = Math.min(0.45 * (dir < 0 ? room.before : room.after), dir < 0 ? d : total - d);
        const step = clamp(reach / 8, 8, 16);
        const m = Math.floor(reach / step);
        for (let j = 1; j <= m; j++) {
          const rise = height * (0.5 + 0.46 * (m > 1 ? (j - 1) / (m - 1) : 1));
          for (const sd of sides) cables.push(cable(deckPoint(d, sd, rise), deckPoint(d + dir * j * step, sd, 0.1), clamp(rCab * 0.8, 0.1, 0.35)));
        }
      }
    }
  }
  return { pylons, cables };
}

// -- the plan and the mesh ------------------------------------------------------------------------------------------------------------------

/** What a piece of this form is built of; the form is `beam` where nothing is added (also for a piece too short, or an arch with no room under it). */
export function planForm(input: FormInput): FormPlan {
  const total = input.s[input.s.length - 1] ?? 0;
  const { form } = bridgeForm(input.structure, input.support);
  const plan: FormPlan = { form, arches: [], trusses: [], pylons: [], cables: [] };
  if (input.p.length < 2 || total < MIN_LENGTH_M) return { ...plan, form: 'beam' };
  if (form === 'arch') plan.arches = planArches(input);
  else if (form === 'truss') plan.trusses = planTruss(input);
  else if (form === 'suspension' || form === 'simple-suspension' || form === 'cable-stayed') Object.assign(plan, planCables(input, form));
  return plan;
}

/** a tube between two points as `sides` flat faces (no caps: they are not seen) */
function tube(out: Soup, a: V3, b: V3, r: number, sides: 3 | 4, rgb: Rgb) {
  const t = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l = Math.hypot(t[0]!, t[1]!, t[2]!);
  if (l < 1e-6) return;
  t[0] = t[0]! / l; t[1] = t[1]! / l; t[2] = t[2]! / l;
  const ref = Math.abs(t[2]!) > 0.9 ? [1, 0, 0] : [0, 0, 1];
  const cross = (x: number[], y: number[]) => [x[1]! * y[2]! - x[2]! * y[1]!, x[2]! * y[0]! - x[0]! * y[2]!, x[0]! * y[1]! - x[1]! * y[0]!];
  const u0 = cross(t, ref), ul = Math.hypot(u0[0]!, u0[1]!, u0[2]!);
  const u = u0.map((c) => c / ul);
  const v = cross(t, u);
  const rr = sides === 4 ? r * Math.SQRT2 : r;
  const phase = sides === 4 ? Math.PI / 4 : Math.PI / 2;
  const dir = (k: number) => { const g = (k / sides) * Math.PI * 2 + phase; return [u[0]! * Math.cos(g) + v[0]! * Math.sin(g), u[1]! * Math.cos(g) + v[1]! * Math.sin(g), u[2]! * Math.cos(g) + v[2]! * Math.sin(g)]; };
  const ring = (c: V3, k: number): V3 => { const q = dir(k); return [c[0] + q[0]! * rr, c[1] + q[1]! * rr, c[2] + q[2]! * rr]; };
  for (let k = 0; k < sides; k++) {
    const m = dir(k + 0.5);
    out.quad(ring(a, k), ring(a, k + 1), ring(b, k + 1), ring(b, k), rgb, m);
  }
}

/** the mesh of an arch: ribs across the deck with columns up to the slab on long spans, or soffit and spandrel walls on short ones */
function buildArch(out: Soup, a: Along, input: FormInput, arch: Arch, C: Palette) {
  const thick = THICKNESS[input.kind];
  const n = ARCH_STEPS;
  const pts = Array.from({ length: n + 1 }, (_, i) => archAt(arch, i));
  const at = (i: number, off: number, up: number): V3 => a.at(pts[i]!.d, off, pts[i]!.z + up);
  const edgeL = (i: number) => a.edge(pts[i]!.d, 1), edgeR = (i: number) => a.edge(pts[i]!.d, -1);
  if (arch.closed) {
    for (let i = 0; i < n; i++) out.quad(at(i, edgeL(i), 0), at(i, edgeR(i), 0), at(i + 1, edgeR(i + 1), 0), at(i + 1, edgeL(i + 1), 0), C.under, [0, 0, -1]);
    for (const side of [1, -1] as const) {
      if (!a.own(arch.from, arch.to, side)) continue;
      const e = (i: number) => (side > 0 ? edgeL(i) : edgeR(i));
      const top = (j: number): V3 => a.at(pts[j]!.d, e(j), a.top(pts[j]!.d) - thick);
      for (let i = 0; i < n; i++) {
        const q = a.at(pts[i]!.d, e(i), 0), c = a.at(pts[i]!.d, 0, 0);
        out.quad(at(i, e(i), 0), at(i + 1, e(i + 1), 0), top(i + 1), top(i), C.fascia, [q[0] - c[0], q[1] - c[1], 0]);
      }
    }
    return;
  }
  const mid = pts[n >> 1]!.d;
  const ribs = clamp(Math.round((a.edge(mid, 1) - a.edge(mid, -1)) / 4.5), 2, 4);
  const wr = input.kind === 'path' ? 0.5 : 1.1;
  const span = arch.to - arch.from;
  const cols = clamp(Math.round(span / 12) - 1, 2, 7);
  for (let r = 0; r < ribs; r++) {
    const off = (d: number) => { const lo = a.edge(d, -1) + wr + 0.3, hi = a.edge(d, 1) - wr - 0.3; return lo + ((hi - lo) * r) / (ribs - 1); };
    const o = pts.map((q) => off(q.d));
    for (let i = 0; i < n; i++) {
      // the intrados and the two sides of the ring
      out.quad(at(i, o[i]! + wr / 2, 0), at(i, o[i]! - wr / 2, 0), at(i + 1, o[i + 1]! - wr / 2, 0), at(i + 1, o[i + 1]! + wr / 2, 0), scale(C.concrete, 0.8), [0, 0, -1]);
      for (const sg of [1, -1]) out.quad(at(i, o[i]! + sg * wr / 2, 0), at(i + 1, o[i + 1]! + sg * wr / 2, 0), at(i + 1, o[i + 1]! + sg * wr / 2, arch.ring), at(i, o[i]! + sg * wr / 2, arch.ring), C.concrete, a.at(pts[i]!.d, sg, 0).map((v, k) => v - a.at(pts[i]!.d, 0, 0)[k]!));
    }
    for (let j = 1; j <= cols; j++) {
      const d = arch.from + (span * j) / (cols + 1);
      const zRing = arch.spring + arch.rise * bow((2 * (d - arch.from)) / span - 1) + arch.ring;
      const zUnder = a.top(d) - thick;
      if (zUnder - zRing < 0.6) continue;
      const q = a.at(d, off(d), 0);
      out.prism(q[0], q[1], a.tangent(d), [wr * 0.4, 0.4], [wr * 0.4, 0.4], zRing - 0.2, zUnder + 0.05, C.concrete, 0.7);
    }
  }
}

/** one pylon's legs and cross beams as boxes */
function buildPylon(out: Soup, a: Along, pylon: Pylon, C: Palette) {
  const h = pylon.height;
  const hw = legHalf(h);
  const tg = a.tangent(pylon.at);
  for (const leg of pylon.legs) out.prism((leg.foot[0] + leg.top[0]) / 2, (leg.foot[1] + leg.top[1]) / 2, tg, [hw * 1.25, hw * 1.5], [hw * 0.9, hw * 1.1], leg.foot[2], leg.top[2], C.steel, 0.55);
  if (pylon.legs.length !== 2) return;
  const [l, r] = pylon.legs;
  const dx = l!.top[0] - r!.top[0], dy = l!.top[1] - r!.top[1];
  const across = Math.hypot(dx, dy);
  if (across < 0.5) return;
  const cx = (l!.top[0] + r!.top[0]) / 2, cy = (l!.top[1] + r!.top[1]) / 2, dir: XY = [dx / across, dy / across];
  const beam = (z: number, th: number) => out.prism(cx, cy, dir, [hw * 0.8, across / 2], [hw * 0.8, across / 2], z - th, z, C.steel);
  beam(pylon.deck + h - 0.2, 1.2);
  if (h >= 20) beam(pylon.deck + Math.max(h * 0.6, 9), 1);
}

export interface FormMesh { pos: Float32Array; col: Float32Array; nor: Float32Array; tris: number }

/** the mesh of a form's plan, or null where it adds nothing */
export function buildForm(input: FormInput, plan: FormPlan = planForm(input)): FormMesh | null {
  if (plan.form === 'beam') return null;
  const C = input.pal ?? DEFAULT_PALETTE;
  const a = along(input);
  const out = new Soup();
  for (const arch of plan.arches) buildArch(out, a, input, arch, C);
  for (const s of [...plan.trusses, ...plan.cables]) tube(out, s.a, s.b, s.r, s.sides, s.mat === 'steel' ? C.steel : C.cable);
  for (const p of plan.pylons) buildPylon(out, a, p, C);
  if (!out.pos.length) return null;
  return { pos: new Float32Array(out.pos), col: new Float32Array(out.col), nor: new Float32Array(out.nor), tris: out.pos.length / 9 };
}
