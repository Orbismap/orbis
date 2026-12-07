// What lies under a bridge, and so how high it has to be. OpenStreetMap has no heights of bridges, but the tiles know what a bridge crosses:
// a road or a railway at ground level wants headroom under the deck, a river some more, and a wide stretch of open water wants ships to
// pass (the wider the water, the higher the bridge: a footbridge over a canal sits low, the bridge over a strait stands 60 m over it).
// Pure functions in lng/lat; lengths in metres along the bridge's line.
import { M_PER_DEG_LAT } from '../../map/view-reach';
import { endKey, type LngLat } from './chains';

/** a stretch of a bridge's line (metres from its start) and the headroom under the deck it needs, metres above the ground */
export interface Need { from: number; to: number; clr: number; on: 'line' | 'water' }
/** a line at ground level the bridge may cross, and the headroom it needs */
/** a line under a bridge: a road or railway, or a river (`water`: the headroom is over water, which a short city bridge spans flat) */
export interface UnderLine { line: readonly LngLat[]; clr: number; water?: boolean }
/** a water area: its rings (outer and holes, even-odd) */
export type WaterArea = readonly (readonly LngLat[])[];

/** headroom over a road, a railway (with its overhead wires), a footway or a cycle way, a river or canal, a brook or a ditch (m) */
export const CLEARANCE = { road: 4.7, rail: 6.2, path: 2.6, river: 5, stream: 1.8 } as const;
/** half the length of the stretch over a crossed line that needs the headroom (m): the width of a road and a margin */
const CROSS_HALF_M = 6;
/** nothing passes under a bridge this close to an end that rests on the ground (m): what crosses there is the road going on, a hair out of place in the tiles */
const END_CROSS_M = 2.5;

/**
 * Headroom over open water by the length of the water under the bridge (m → m). Ships pass under the long ones: a canal bridge is a few
 * metres over the water, a harbour bridge some 30, the bridge over a strait 60 and more.
 */
export const WATER_CLEARANCE: readonly [number, number][] = [[0, 2.5], [30, 4], [80, 6.5], [200, 14], [400, 30], [800, 46], [1500, 60], [2500, 66]];

export function waterClearance(run: number): number {
  const t = WATER_CLEARANCE;
  if (run <= t[0]![0]) return t[0]![1];
  for (let i = 1; i < t.length; i++) {
    const [x1, y1] = t[i]!;
    if (run <= x1) { const [x0, y0] = t[i - 1]!; return y0 + ((y1 - y0) * (run - x0)) / (x1 - x0); }
  }
  return t[t.length - 1]![1];
}

/** metres per degree of longitude and latitude near `lat` */
export function frameAt(lat: number): { kx: number; ky: number } {
  return { kx: M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180), ky: M_PER_DEG_LAT };
}

/** the length along a line at every vertex (m) */
export function stations(line: readonly LngLat[], kx: number, ky: number): number[] {
  const s = [0];
  for (let i = 1; i < line.length; i++) s.push(s[i - 1]! + Math.hypot((line[i]![0] - line[i - 1]![0]) * kx, (line[i]![1] - line[i - 1]![1]) * ky));
  return s;
}

/** Segments of the lines under, in a grid of cells, so that a bridge looks only at those near it. */
export class LineIndex {
  private cells = new Map<string, { ax: number; ay: number; bx: number; by: number; clr: number; water?: boolean }[]>();
  constructor(lines: readonly UnderLine[], private kx: number, private ky: number, private cell = 80) {
    for (const u of lines) {
      for (let i = 1; i < u.line.length; i++) {
        const a = u.line[i - 1]!, b = u.line[i]!;
        const seg = { ax: a[0] * kx, ay: a[1] * ky, bx: b[0] * kx, by: b[1] * ky, clr: u.clr, water: u.water };
        for (const k of this.keys(seg.ax, seg.ay, seg.bx, seg.by)) (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(seg);
      }
    }
  }

  private *keys(ax: number, ay: number, bx: number, by: number) {
    const c = this.cell;
    for (let x = Math.floor(Math.min(ax, bx) / c); x <= Math.floor(Math.max(ax, bx) / c); x++)
      for (let y = Math.floor(Math.min(ay, by) / c); y <= Math.floor(Math.max(ay, by) / c); y++) yield `${x},${y}`;
  }

  /** The places (m along the line) where `line` crosses a line of the index, with the headroom each needs. */
  crossings(line: readonly LngLat[]): { s: number; clr: number; water: boolean }[] {
    const out: { s: number; clr: number; water: boolean }[] = [];
    let s0 = 0;
    for (let i = 1; i < line.length; i++) {
      const ax = line[i - 1]![0] * this.kx, ay = line[i - 1]![1] * this.ky, bx = line[i]![0] * this.kx, by = line[i]![1] * this.ky;
      const len = Math.hypot(bx - ax, by - ay);
      const seen = new Set<object>();
      for (const k of this.keys(ax, ay, bx, by)) {
        for (const g of this.cells.get(k) ?? []) {
          if (seen.has(g)) continue;
          seen.add(g);
          const t = segmentHit(ax, ay, bx, by, g.ax, g.ay, g.bx, g.by);
          if (t !== null) out.push({ s: s0 + t * len, clr: g.clr, water: !!g.water });
        }
      }
      s0 += len;
    }
    return out;
  }
}

/** where along a→b the segment c→d crosses it (0..1), or null; segments that only touch at an end do not cross */
export function segmentHit(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): number | null {
  const rx = bx - ax, ry = by - ay, sx = dx - cx, sy = dy - cy;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((cx - ax) * sy - (cy - ay) * sx) / den;
  const u = ((cx - ax) * ry - (cy - ay) * rx) / den;
  const e = 1e-6;
  return t > e && t < 1 - e && u > e && u < 1 - e ? t : null;
}

/** even-odd: is the point inside the area */
export function insideArea(p: LngLat, rings: WaterArea): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i]!, b = ring[j]!;
      if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
  }
  return inside;
}

/** water areas with their bounds, for a quick look-up */
export interface WaterIndex { areas: { rings: WaterArea; box: [number, number, number, number] }[] }

export function waterIndex(areas: readonly WaterArea[]): WaterIndex {
  return {
    areas: areas.filter((r) => r.length && r[0]!.length >= 3).map((rings) => {
      const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const p of rings[0]!) { box[0] = Math.min(box[0], p[0]); box[1] = Math.min(box[1], p[1]); box[2] = Math.max(box[2], p[0]); box[3] = Math.max(box[3], p[1]); }
      return { rings, box };
    }),
  };
}

const isWet = (p: LngLat, w: WaterIndex) => w.areas.some((a) => p[0] >= a.box[0] && p[0] <= a.box[2] && p[1] >= a.box[1] && p[1] <= a.box[3] && insideArea(p, a.rings));

/** sampling step along a bridge for the water test (m); a gap of dry land shorter than this joins two stretches of water (a pier island, a mole) */
const WET_STEP_M = 5;
const WET_GAP_M = 30;

/** The stretches [from, to] (m along the line) over water. */
export function wetStretches(line: readonly LngLat[], water: WaterIndex, kx: number, ky: number): [number, number][] {
  if (!water.areas.length || line.length < 2) return [];
  const s = stations(line, kx, ky);
  const total = s[s.length - 1]!;
  const out: [number, number][] = [];
  let from = -1, last = -1;
  let i = 0;
  for (let d = 0; d <= total + 1e-6; d += WET_STEP_M) {
    while (i < s.length - 2 && s[i + 1]! < d) i++;
    const t = Math.min(1, Math.max(0, (d - s[i]!) / ((s[i + 1]! - s[i]!) || 1)));
    const p: LngLat = [line[i]![0] + (line[i + 1]![0] - line[i]![0]) * t, line[i]![1] + (line[i + 1]![1] - line[i]![1]) * t];
    if (isWet(p, water)) {
      if (from >= 0 && d - last > WET_GAP_M) { out.push([from, last]); from = -1; }
      if (from < 0) from = d;
      last = d;
    }
  }
  if (from >= 0) out.push([from, last]);
  // the stretch reaches half a step beyond the last wet sample on either side (not beyond the line)
  return out.map(([a, b]) => [Math.max(0, a - WET_STEP_M / 2), Math.min(total, b + WET_STEP_M / 2)] as [number, number]).filter(([a, b]) => b - a >= WET_STEP_M);
}

/** a bridge as the needs are worked out for: its line, its length, and which ends meet which other bridges */
export interface NeedPiece { id: string; line: readonly LngLat[]; joins: readonly (readonly { id: string; end: 0 | 1 }[])[] }

/**
 * The headroom every bridge needs. Crossed lines need theirs around the crossing. Water needs headroom by its length; a long bridge is mapped
 * in several pieces, so the stretches of water that run on from one piece into the next count as one (the Golden Gate's water is one strait,
 * however many ways the bridge is mapped in).
 */
export function bridgeNeeds(pieces: readonly NeedPiece[], under: LineIndex | null, water: WaterIndex | null, kx: number, ky: number): Map<string, Need[]> {
  const out = new Map<string, Need[]>();
  const lengths = new Map<string, number>();
  const wet = new Map<string, [number, number][]>();
  for (const p of pieces) {
    const s = stations(p.line, kx, ky);
    const len = s[s.length - 1]!;
    lengths.set(p.id, len);
    const needs: Need[] = [];
    const atAbutment = (at: number) => (at < END_CROSS_M && !p.joins[0]?.length) || (len - at < END_CROSS_M && !p.joins[1]?.length);
    if (under) for (const c of under.crossings(p.line)) if (!atAbutment(c.s)) needs.push({ from: Math.max(0, c.s - CROSS_HALF_M), to: Math.min(len, c.s + CROSS_HALF_M), clr: c.clr, on: c.water ? 'water' : 'line' });
    out.set(p.id, needs);
    if (water) wet.set(p.id, wetStretches(p.line, water, kx, ky));
  }
  // stretches of water that run over the joint of two pieces are one: union-find over the stretches
  const parent = new Map<string, string>();
  const find = (k: string): string => { let r = k; while (parent.get(r) !== r) r = parent.get(r)!; parent.set(k, r); return r; };
  for (const [id, list] of wet) list.forEach((_, i) => parent.set(`${id}#${i}`, `${id}#${i}`));
  const atEnd = (id: string, end: 0 | 1): number => {
    const list = wet.get(id) ?? [];
    const len = lengths.get(id) ?? 0;
    return list.findIndex(([a, b]) => (end === 0 ? a <= WET_STEP_M * 1.5 : b >= len - WET_STEP_M * 1.5));
  };
  for (const p of pieces) {
    for (const end of [0, 1] as const) {
      const i = atEnd(p.id, end);
      if (i < 0) continue;
      for (const j of p.joins[end] ?? []) {
        if (!wet.has(j.id)) continue;
        const k = atEnd(j.id, j.end);
        if (k >= 0) { const [x, y] = [find(`${p.id}#${i}`), find(`${j.id}#${k}`)]; if (x !== y) parent.set(x, y); }
      }
    }
  }
  const run = new Map<string, number>();
  for (const [id, list] of wet) list.forEach(([a, b], i) => { const r = find(`${id}#${i}`); run.set(r, (run.get(r) ?? 0) + (b - a)); });
  for (const [id, list] of wet) {
    list.forEach(([a, b], i) => out.get(id)!.push({ from: a, to: b, clr: waterClearance(run.get(find(`${id}#${i}`))!), on: 'water' }));
  }
  return out;
}

/** how far the road on from a bridge end is followed for its ramp (m) */
export const APPROACH_M = 260;

/** a road that goes on at a node must keep at least this straight (cosine of the turn) to be followed further */
const ON_COS = 0.7;

/**
 * The line at ground level that goes on from a bridge's end (starting at the end): of the ground lines that meet the end, the one that goes on
 * most straight, and on across the nodes where the road is split into several ways (the straightest that goes on), for some 260 m. Null where
 * none goes on. The ramp up to a bridge is built along it. It stops at the end of another bridge (`stops`: their keys): the stretch between two
 * bridges is one link, not two ramps.
 */
export function approachAt(line: readonly LngLat[], end: 0 | 1, ground: ReadonlyMap<string, readonly (readonly LngLat[])[]>, kx: number, ky: number, stops: ReadonlySet<string> = new Set()): LngLat[] | null {
  const n = line.length;
  const [p, q] = end === 0 ? [line[0]!, line[1]!] : [line[n - 1]!, line[n - 2]!];
  /** the ground line from `at` that goes on most straight from the heading (ox, oy), oriented away from `at` */
  const next = (at: LngLat, ox: number, oy: number, min: number, from?: readonly LngLat[]): readonly LngLat[] | null => {
    const ol = Math.hypot(ox, oy) || 1;
    let best: readonly LngLat[] | null = null, bestDot = min;
    for (const g of ground.get(endKey(at)) ?? []) {
      if (g.length < 2 || g === from) continue;
      const forward = endKey(g[0]!) === endKey(at) ? g : [...g].reverse();
      const dx = (forward[1]![0] - forward[0]![0]) * kx, dy = (forward[1]![1] - forward[0]![1]) * ky;
      const dot = (dx * ox + dy * oy) / ((Math.hypot(dx, dy) || 1) * ol);
      if (dot > bestDot) { bestDot = dot; best = forward; }
    }
    return best;
  };
  let cur = next(p, (p[0] - q[0]) * kx, (p[1] - q[1]) * ky, 0.3);
  if (!cur) return null;
  const out: LngLat[] = [cur[0]!];
  const seen = new Set<string>([endKey(p)]);
  let d = 0;
  for (;;) {
    let i = 1;
    for (; i < cur.length && d < APPROACH_M; i++) {
      d += Math.hypot((cur[i]![0] - cur[i - 1]![0]) * kx, (cur[i]![1] - cur[i - 1]![1]) * ky);
      out.push(cur[i]!);
    }
    const last = out[out.length - 1]!;
    const k = endKey(last);
    // the whole way followed, short of the length: on at its end node, unless a bridge starts there (or it runs in a circle)
    if (i < cur.length || d >= APPROACH_M || stops.has(k) || seen.has(k)) break;
    seen.add(k);
    const prev = out[out.length - 2]!;
    const on = next(last, (last[0] - prev[0]) * kx, (last[1] - prev[1]) * ky, ON_COS, cur);
    if (!on) break;
    cur = on;
  }
  return out;
}
