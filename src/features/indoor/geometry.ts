// Polygon unions and differences in local metres, made robust for real OSM data: vertices are snapped to a centimetre grid, unions run in
// batches of neighbours, and where the library gives up the unmerged pieces are kept (they overlap, but nothing goes missing). Pure.
import clipping, { type Geom } from 'polygon-clipping';
import type { XY } from '../../render/roadgeom';

/** rings of one polygon: the outer one, then holes; each closed */
export type Poly = XY[][];
export interface Merged {
  shape: Poly[];
  /** how often the library threw and pieces were kept as they were */
  failed: number;
}

const BATCH = 24;
const snap = (v: number) => Math.round(v * 100) / 100;

export function ringArea(ring: readonly XY[]): number {
  let sum = 0;
  for (let i = 1; i < ring.length; i++) sum += ring[i - 1]![0] * ring[i]![1] - ring[i]![0] * ring[i - 1]![1];
  return Math.abs(sum / 2);
}

function snapRing(ring: readonly XY[]): XY[] | null {
  const out: XY[] = [];
  for (const [x, y] of ring) {
    const p: XY = [snap(x), snap(y)], q = out[out.length - 1];
    if (!q || q[0] !== p[0] || q[1] !== p[1]) out.push(p);
  }
  const a = out[0], b = out[out.length - 1];
  if (a && b && (a[0] !== b[0] || a[1] !== b[1])) out.push([a[0], a[1]]);
  return out.length >= 4 && ringArea(out) > 1e-3 ? out : null;
}

/** a polygon on the grid; null where nothing is left of it */
export function snapPoly(poly: readonly (readonly XY[])[]): Poly | null {
  const outer = poly[0] && snapRing(poly[0]);
  if (!outer) return null;
  return [outer, ...poly.slice(1).map(snapRing).filter((r): r is XY[] => !!r)];
}

const run = (op: () => Poly[]): Poly[] | null => {
  try {
    return op();
  } catch {
    return null;
  }
};
const union = (parts: readonly Poly[][]) => run(() => clipping.union(...(parts as unknown as [Geom, ...Geom[]])) as Poly[]);

export function unionAll(polys: readonly (readonly (readonly XY[])[])[]): Merged {
  // neighbours first, so that the intermediate shapes stay small
  const sorted = polys.map(snapPoly).filter((p): p is Poly => !!p).sort((a, b) => a[0]![0]![0] - b[0]![0]![0] || a[0]![0]![1] - b[0]![0]![1]);
  let failed = 0;
  const merge = (parts: Poly[][]) => {
    const merged = union(parts);
    if (merged) return merged;
    failed++;
    return parts.flat();
  };
  let round: Poly[][] = [];
  for (let i = 0; i < sorted.length; i += BATCH) round.push(merge(sorted.slice(i, i + BATCH).map((p) => [p])));
  while (round.length > 1) {
    const next: Poly[][] = [];
    for (let i = 0; i < round.length; i += 2) next.push(i + 1 < round.length ? merge([round[i]!, round[i + 1]!]) : round[i]!);
    round = next;
  }
  return { shape: round[0] ?? [], failed };
}

/** `shape` without the `cuts`; null where the library gives up */
export function subtract(shape: readonly Poly[], cuts: readonly (readonly (readonly XY[])[])[]): Poly[] | null {
  const holes = cuts.map(snapPoly).filter((p): p is Poly => !!p);
  if (!holes.length || !shape.length) return [...shape];
  return run(() => clipping.difference(shape as unknown as Geom, ...(holes as unknown as Geom[])) as Poly[]);
}

/** the rectangle along a..a+u from `s` to `e` metres, reaching `half` to both sides: a closed ring */
export function edgeRect(a: XY, u: XY, s: number, e: number, half: number): XY[] {
  const at = (t: number, side: number): XY => [a[0] + u[0] * t - u[1] * side, a[1] + u[1] * t + u[0] * side];
  const first = at(s, -half);
  return [first, at(e, -half), at(e, half), at(s, half), first];
}

const signedArea = (ring: readonly XY[]) => {
  let sum = 0;
  for (let i = 1; i < ring.length; i++) sum += ring[i - 1]![0] * ring[i]![1] - ring[i]![0] * ring[i - 1]![1];
  return sum / 2;
};
/** a corner is mitred up to this multiple of the offset, a sharper one is cut short */
const MITRE = 2;

/** A closed ring moved `by` metres: out of its inside where positive. Corners are mitred; a ring too thin for a negative offset folds over. */
export function offsetRing(ring: readonly XY[], by: number): XY[] {
  const pts = ring.slice(0, -1).filter((p, i, all) => { const q = all[(i || all.length) - 1]!; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.01; });
  if (pts.length < 3) return [...ring];
  const out = signedArea(ring) > 0 ? by : -by;
  // the normal to the right of each edge, which is outwards on a counter-clockwise ring
  const normals = pts.map((a, i): XY => {
    const b = pts[(i + 1) % pts.length]!, dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
    return [dy / l, -dx / l];
  });
  const moved = pts.map((p, i): XY => {
    const a = normals[(i || pts.length) - 1]!, b = normals[i]!;
    const k = Math.min(MITRE * MITRE / 2, 1 / Math.max(1e-6, 1 + a[0] * b[0] + a[1] * b[1]));
    return [p[0] + (a[0] + b[0]) * k * out, p[1] + (a[1] + b[1]) * k * out];
  });
  return [...moved, moved[0]!];
}

/** a polygon grown by `by`: the outer ring out, the holes in */
export const grow = (poly: readonly (readonly XY[])[], by: number): Poly => poly.map((ring, i) => offsetRing(ring, i ? -by : by));
