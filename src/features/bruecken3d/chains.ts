// Joins the pieces of lines that vector tiles cut up. A bridge crossing a tile border comes in two (or more) pieces, and the buffer around a tile makes
// the pieces overlap: each tile stops its copy somewhere inside the neighbour's geometry, at a point that is a vertex of its own line only, and the copies keep different vertices of the same stretch.
// Both are undone the same way: a vertex that lies on another piece's segment splits that segment there, equal segments count once, and the
// result is walked into chains from end to end (a chain stops where three or more segments meet).
import { M_PER_DEG_LAT } from '../../map/view-reach';

export type LngLat = [number, number];

/** a vertex this close to another piece's segment (m) is on it */
const SNAP_M = 0.6;
/** the size of a cell of the grid the vertices are looked up in (m) */
const CELL_M = 20;
/** vertex key: tile coordinates of neighbours share one lattice, so equal points come out equal; ~1 cm of longitude */
export const endKey = (p: LngLat) => `${Math.round(p[0] * 1e7)},${Math.round(p[1] * 1e7)}`;

export function joinPieces(pieces: readonly (readonly LngLat[])[]): LngLat[][] {
  const live = pieces.filter((p) => p.length >= 2);
  if (!live.length) return [];
  const lat0 = live[0]![0]![1];
  const kx = M_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180);
  const mx = (p: LngLat) => p[0] * kx;
  const my = (p: LngLat) => p[1] * M_PER_DEG_LAT;

  // every vertex, with the pieces it belongs to, in a grid of cells (a segment looks only at the cells it passes)
  const owners = new Map<string, { p: LngLat; of: Set<number> }>();
  const grid = new Map<string, string[]>();
  const cell = (x: number, y: number) => `${Math.floor(x / CELL_M)},${Math.floor(y / CELL_M)}`;
  live.forEach((p, i) => {
    for (const v of p) {
      const k = endKey(v);
      const o = owners.get(k);
      if (o) { o.of.add(i); continue; }
      owners.set(k, { p: v, of: new Set([i]) });
      const c = cell(mx(v), my(v));
      (grid.get(c) ?? grid.set(c, []).get(c)!).push(k);
    }
  });

  // 1) every vertex of another piece that lies on a segment becomes a vertex of it: the copies the tiles overlap in (each with the vertices
  // its own tile kept) then hold the same vertices, in the same order, and count once below
  const split: LngLat[][] = live.map((p, self) => {
    const out: LngLat[] = [p[0]!];
    for (let i = 1; i < p.length; i++) {
      const a = p[i - 1]!, b = p[i]!;
      const ax = mx(a), ay = my(a), bx = mx(b), by = my(b);
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const onIt: { t: number; e: LngLat }[] = [];
      if (len2 > 0) {
        const ka = endKey(a), kb = endKey(b);
        const seen = new Set<string>();
        const [x0, x1] = [Math.floor((Math.min(ax, bx) - SNAP_M) / CELL_M), Math.floor((Math.max(ax, bx) + SNAP_M) / CELL_M)];
        const [y0, y1] = [Math.floor((Math.min(ay, by) - SNAP_M) / CELL_M), Math.floor((Math.max(ay, by) + SNAP_M) / CELL_M)];
        for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
          for (const k of grid.get(`${cx},${cy}`) ?? []) {
            if (k === ka || k === kb || seen.has(k)) continue;
            seen.add(k);
            const o = owners.get(k)!;
            // a vertex of this piece alone is no reason to split it
            if (o.of.size === 1 && o.of.has(self)) continue;
            const ex = mx(o.p), ey = my(o.p);
            const t = ((ex - ax) * dx + (ey - ay) * dy) / len2;
            if (t <= 0 || t >= 1) continue;
            if (Math.hypot(ax + dx * t - ex, ay + dy * t - ey) <= SNAP_M) onIt.push({ t, e: o.p });
          }
        }
        onIt.sort((u, v) => u.t - v.t);
      }
      for (const { e } of onIt) out.push(e);
      out.push(b);
    }
    return out;
  });

  // 2) the segments, each once
  const at = new Map<string, LngLat>();
  const next = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (a === b) return;
    (next.get(a) ?? next.set(a, new Set()).get(a)!).add(b);
    (next.get(b) ?? next.set(b, new Set()).get(b)!).add(a);
  };
  for (const p of split) {
    for (let i = 0; i < p.length; i++) {
      const k = endKey(p[i]!);
      if (!at.has(k)) at.set(k, p[i]!);
      if (i) link(endKey(p[i - 1]!), k);
    }
  }

  // 3) chains: from every node that is no plain pass-through, along each segment not walked yet, until the next such node
  const walked = new Set<string>();
  const edge = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const out: LngLat[][] = [];
  const walk = (start: string, first: string) => {
    const chain = [at.get(start)!];
    let prev = start, cur = first;
    for (;;) {
      walked.add(edge(prev, cur));
      chain.push(at.get(cur)!);
      const around = next.get(cur)!;
      if (around.size !== 2) break;
      const [x, y] = [...around];
      const onward = x === prev ? y! : x!;
      if (walked.has(edge(cur, onward))) break;
      prev = cur;
      cur = onward;
    }
    out.push(chain);
  };
  for (const [k, around] of next) {
    if (around.size === 2) continue;
    for (const o of around) if (!walked.has(edge(k, o))) walk(k, o);
  }
  // rings (no node that stops a walk) are left out: no bridge is one
  return out;
}
