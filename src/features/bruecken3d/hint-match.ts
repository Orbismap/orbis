// Which hint belongs to which piece. The OpenFreeMap tiles have no way ids, so a hint (`hints.ts`) is found by its geometry, in metres, the same
// whatever order the hints came in: a bridge piece belongs to the outline it mostly lies in, to the bridge way it runs along, a flight of steps to
// the hint flight it overlaps. Pure functions: lines and rings in, what matched out.
import { tileOf } from '../../data/tilePoints';
import type { LngLat } from './chains';
import type { HintArea, HintLine, HintStep } from './hints';

const M_PER_DEG = 111_320;
/** the points of a line are looked at this far apart (m) */
export const SAMPLE_M = 2;
/** a piece lies in an outline when this share of its length is inside it, the outline widened by OUTLINE_BUFFER_M */
export const OUTLINE_SHARE = 0.6;
export const OUTLINE_BUFFER_M = 2;
/** a line matches one it overlaps over this share of the shorter one, at this mean distance (m); a point is in the overlap within LINE_NEAR_M of the other line */
export const LINE_SHARE = 0.6;
export const LINE_MEAN_M = 3;
export const LINE_NEAR_M = 8;
/** the outline of a bridge goes on in the next tile when it comes this near its edge (m): the neighbours a ring's tiles include */
export const OUTLINE_REACH_M = 30;

type XY = [number, number];

/** metres around the first point of a line (x east, y north) */
function frame(origin: LngLat) {
  const kx = M_PER_DEG * Math.cos((origin[1] * Math.PI) / 180);
  return (p: readonly number[]): XY => [(p[0]! - origin[0]) * kx, (p[1]! - origin[1]) * M_PER_DEG];
}

/** the points of a line `step` metres apart (both ends included), with the length along the line at each */
function sampleLine(pts: readonly XY[], step = SAMPLE_M): { p: XY[]; s: number[] } {
  const p: XY[] = [pts[0]!], s = [0];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d < 1e-9) continue;
    const n = Math.max(1, Math.ceil(d / step));
    for (let k = 1; k <= n; k++) { p.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]); s.push(s[s.length - 1]! + d / n); }
  }
  return { p, s };
}

/** the nearest point of a polyline to a place: its distance and its length along the line */
function nearest(pt: XY, line: readonly XY[], along: readonly number[]): { d: number; t: number } {
  let best = { d: Infinity, t: 0 };
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!, b = line[i]!;
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const u = l2 ? Math.max(0, Math.min(1, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / l2)) : 0;
    const d = Math.hypot(a[0] + dx * u - pt[0], a[1] + dy * u - pt[1]);
    if (d < best.d) best = { d, t: along[i - 1]! + u * Math.sqrt(l2) };
  }
  return best;
}

const lengthOf = (pts: readonly XY[]) => { let l = 0; for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]); return l; };
const alongOf = (pts: readonly XY[]) => { const s = [0]; for (let i = 1; i < pts.length; i++) s.push(s[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1])); return s; };

const bounds = (pts: readonly (readonly number[])[]): [number, number, number, number] => {
  const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of pts) { b[0] = Math.min(b[0], p[0]!); b[1] = Math.min(b[1], p[1]!); b[2] = Math.max(b[2], p[0]!); b[3] = Math.max(b[3], p[1]!); }
  return b;
};
const meets = (a: readonly number[], b: readonly number[], pad = 0) => a[0]! <= b[2]! + pad && a[2]! >= b[0]! - pad && a[1]! <= b[3]! + pad && a[3]! >= b[1]! - pad;
/** a box in degrees widened by metres */
const widen = (b: readonly number[], m: number, lat: number): [number, number, number, number] => {
  const dy = m / M_PER_DEG, dx = m / (M_PER_DEG * Math.max(0.05, Math.cos((lat * Math.PI) / 180)));
  return [b[0]! - dx, b[1]! - dy, b[2]! + dx, b[3]! + dy];
};

const inRing = (ring: readonly XY[], [x, y]: XY) => {
  let r = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if (ring[i]![1] > y !== ring[j]![1] > y && x < ((ring[j]![0] - ring[i]![0]) * (y - ring[i]![1])) / (ring[j]![1] - ring[i]![1]) + ring[i]![0]) r = !r;
  return r;
};
const distToRing = (ring: readonly XY[], pt: XY) => nearest(pt, ring, alongOf(ring)).d;

const sameLayer = (a?: number, b?: number) => a === undefined || b === undefined || a === b;
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** the outline a piece belongs to: its key, the pieces of it near the piece (`seed`), the share of the piece's length inside */
export interface OutlineMatch { key: string; seed: HintArea[]; share: number }

/**
 * The outline a bridge piece lies in: the one that holds at least OUTLINE_SHARE of the piece's length (the ring widened by OUTLINE_BUFFER_M; the
 * pieces of an outline cut at tile edges count together). Of several, the one of the piece's own layer when both have one, then the one that holds most
 * of the piece, then by key: so it does not depend on the order of `areas`.
 */
export function matchOutline(line: readonly LngLat[], layer: number | undefined, areas: readonly HintArea[]): OutlineMatch | null {
  if (line.length < 2 || !areas.length) return null;
  const toLocal = frame(line[0]!);
  const pts = line.map(toLocal), samples = sampleLine(pts).p;
  const box = widen(bounds(line), OUTLINE_BUFFER_M + 1, line[0]![1]);
  const byKey = new Map<string, { area: HintArea; ring: XY[] }[]>();
  for (const a of areas) if (meets(bounds(a.ring), box)) (byKey.get(a.key) ?? byKey.set(a.key, []).get(a.key)!).push({ area: a, ring: a.ring.map(toLocal) });
  const found: (OutlineMatch & { layerOk: boolean })[] = [];
  for (const [key, rings] of byKey) {
    let inside = 0;
    for (const p of samples) if (rings.some((r) => inRing(r.ring, p) || distToRing(r.ring, p) <= OUTLINE_BUFFER_M)) inside++;
    const share = inside / samples.length;
    if (share < OUTLINE_SHARE) continue;
    const own = rings.map((r) => r.area.layer).find((l) => l !== undefined);
    found.push({ key, share, seed: rings.map((r) => r.area), layerOk: own !== undefined && layer !== undefined && own === layer });
  }
  found.sort((a, b) => Number(b.layerOk) - Number(a.layerOk) || b.share - a.share || cmp(a.key, b.key));
  return found[0] ?? null;
}

/** the zoom-14 tiles a box (degrees) touches */
function tilesOfBox(box: readonly number[], lat: number): [number, number][] {
  const w = widen(box, OUTLINE_REACH_M, lat);
  const [x0, y1] = tileOf(w[0], w[1], 14), [x1, y0] = tileOf(w[2], w[3], 14);
  const out: [number, number][] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([x, y]);
  return out;
}

/** a stable order for the rings of an outline: by tile, then by where the ring starts */
const ringOrder = (a: HintArea, b: HintArea) => a.tile[0] - b.tile[0] || a.tile[1] - b.tile[1] || a.ring[0]![0] - b.ring[0]![0] || a.ring[0]![1] - b.ring[0]![1] || a.ring.length - b.ring.length;

/**
 * The whole of an outline as far as the tiles say: the rings of the same key (`all`) in the tiles that the rings known so far reach into (a ring
 * that comes near the edge of its tile goes on in the next), again and again. `tiles` are all the tiles the result stands on, those not yet loaded
 * included: until every one of them is there, the result may grow, afterwards it is the same whatever else is loaded.
 */
export function outlineReach(seed: readonly HintArea[], all: readonly HintArea[]): { rings: HintArea[]; tiles: [number, number][] } {
  const rings = new Set<HintArea>(seed);
  const tiles = new Map<string, [number, number]>();
  const reach = (a: HintArea) => { for (const t of tilesOfBox(bounds(a.ring), a.ring[0]![1])) tiles.set(`${t[0]}/${t[1]}`, t); };
  for (const a of seed) { reach(a); tiles.set(`${a.tile[0]}/${a.tile[1]}`, a.tile); }
  for (let grew = true; grew;) {
    grew = false;
    for (const a of all) {
      if (rings.has(a) || !tiles.has(`${a.tile[0]}/${a.tile[1]}`)) continue;
      rings.add(a);
      reach(a);
      grew = true;
    }
  }
  return { rings: [...rings].sort(ringOrder), tiles: [...tiles.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]) };
}

/** the rings of an outline near a piece (their box within `m` of the piece's): what the solver needs of a long outline */
export function ringsNear(rings: readonly HintArea[], line: readonly LngLat[], m = OUTLINE_REACH_M): HintArea[] {
  const box = widen(bounds(line), m, line[0]![1]);
  return rings.filter((r) => meets(bounds(r.ring), box));
}

interface Overlap { share: number; mean: number; /** the shorter line runs along the longer (not against it) */ same: boolean }

/** How a line lies along another: the share of the shorter one within LINE_NEAR_M of the other, at what mean distance, and whether they run the same way. */
function overlap(a: readonly XY[], b: readonly XY[]): Overlap {
  const [short, long] = lengthOf(a) <= lengthOf(b) ? [a, b] : [b, a];
  const along = alongOf(long), s = sampleLine(short);
  let n = 0, sum = 0, first: number | undefined, last = 0;
  for (const p of s.p) {
    const r = nearest(p, long, along);
    if (r.d > LINE_NEAR_M) continue;
    n++; sum += r.d;
    first ??= r.t;
    last = r.t;
  }
  return { share: n / s.p.length, mean: n ? sum / n : Infinity, same: first === undefined || last >= first };
}

const fits = (o: Overlap) => o.share >= LINE_SHARE && o.mean <= LINE_MEAN_M;

/** The bridge ways a piece runs along (the hint lines that overlap it: one way is cut at tile edges and comes more than once). */
export function matchLines(line: readonly LngLat[], layer: number | undefined, lines: readonly HintLine[]): HintLine[] {
  if (line.length < 2) return [];
  const toLocal = frame(line[0]!);
  const mine = line.map(toLocal), box = widen(bounds(line), LINE_NEAR_M, line[0]![1]);
  const out: HintLine[] = [];
  for (const h of lines) {
    if (!sameLayer(layer, h.layer) || !meets(bounds(h.line), box)) continue;
    if (fits(overlap(mine, h.line.map(toLocal)))) out.push(h);
  }
  return out;
}

/**
 * The hint flight a line of steps is: the one that overlaps it most, the same layer when both have one. `reversed` when the line runs against the
 * hint (the hint's `incline` is then the other way round for this line: see `inclineFor`).
 */
export function matchSteps(line: readonly LngLat[], layer: number | undefined, steps: readonly HintStep[]): { hint: HintStep; reversed: boolean } | null {
  if (line.length < 2) return null;
  const toLocal = frame(line[0]!);
  const mine = line.map(toLocal), box = widen(bounds(line), LINE_NEAR_M, line[0]![1]);
  const found: { hint: HintStep; o: Overlap; key: string }[] = [];
  for (const h of steps) {
    if (!sameLayer(layer, h.layer) || !meets(bounds(h.line), box)) continue;
    const o = overlap(mine, h.line.map(toLocal));
    if (fits(o)) found.push({ hint: h, o, key: JSON.stringify(h) });
  }
  found.sort((a, b) => b.o.share - a.o.share || a.o.mean - b.o.mean || cmp(a.key, b.key));
  return found[0] ? { hint: found[0].hint, reversed: !found[0].o.same } : null;
}

/** the incline of a hint flight as seen along a line that runs with it or against it */
export const inclineFor = (incline: 'up' | 'down' | undefined, reversed: boolean): 'up' | 'down' | undefined =>
  incline && reversed ? (incline === 'up' ? 'down' : 'up') : incline;
