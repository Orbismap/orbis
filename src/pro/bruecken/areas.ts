// The measured carriageways (`RoadNetSample.areas`) on the stage: one sheet over the streets of the ground, whose widths are estimates, with a kerb and an edge
// like theirs. Its heights are read once on a grid (the streets' tops, level beyond their edges) and are straight between its points, for the sheet and for the
// paint on it alike, so no line sinks into the asphalt on a slope. Pure functions in local metres (see roads.ts).
import earcut from 'earcut';
import type { Palette, Rgb, XY } from './deck';
import type { Soup } from './deck';

/** the grid of the heights (m) */
const STEP = 4;
/** the sheet lies this far over the streets' own asphalt (m) */
const OVER = 0.02;
const KERB_DROP = 0.05, SKIRT = 0.35;
const UP = [0, 0, 1];

/** keeps the part of a ring on one side of a line parallel to an axis (Sutherland-Hodgman) */
function half(ring: readonly XY[], axis: 0 | 1, at: number, sign: 1 | -1): XY[] {
  const out: XY[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const da = (a[axis] - at) * sign, db = (b[axis] - at) * sign;
    if (da >= 0) out.push(a);
    if ((da > 0 && db < 0) || (da < 0 && db > 0)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}
const slab = (rings: readonly XY[][], axis: 0 | 1, from: number): XY[][] => {
  const out = rings.map((r) => half(half(r, axis, from, 1), axis, from + STEP, -1));
  return (out[0]?.length ?? 0) >= 3 ? out.filter((r) => r.length >= 3) : [];
};
const range = (ring: readonly XY[], axis: 0 | 1): [number, number] => {
  let lo = Infinity, hi = -Infinity;
  for (const p of ring) { lo = Math.min(lo, p[axis]); hi = Math.max(hi, p[axis]); }
  return [Math.floor(lo / STEP), Math.ceil(hi / STEP)];
};

/** an outline without its closing point and points that lie on each other */
const open = (ring: readonly XY[]): XY[] => ring.filter((p, i) => { const q = ring[(i + 1) % ring.length]!; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.01; });

export class AreaSheet {
  private nodes = new Map<string, number>();
  private cells = new Map<string, XY[][][]>();
  private areas: XY[][][];
  /** `topAt`: the height of the streets' asphalt, also beside them */
  constructor(areas: readonly (readonly XY[])[][], private topAt: (x: number, y: number) => number) {
    this.areas = areas.map((rings) => rings.map(open).filter((r) => r.length >= 3)).filter((rings) => rings.length > 0);
  }

  private node(i: number, j: number): number {
    const k = `${i},${j}`;
    let z = this.nodes.get(k);
    if (z === undefined) { z = this.topAt(i * STEP, j * STEP) + OVER; this.nodes.set(k, z); }
    return z;
  }

  /** the height of the sheet, as if it went on everywhere */
  z(x: number, y: number): number {
    const i = Math.floor(x / STEP), j = Math.floor(y / STEP), u = x / STEP - i, v = y / STEP - j;
    return (this.node(i, j) * (1 - u) + this.node(i + 1, j) * u) * (1 - v) + (this.node(i, j + 1) * (1 - u) + this.node(i + 1, j + 1) * u) * v;
  }

  /** whether a place is on it (after `build`) */
  has(x: number, y: number): boolean {
    return (this.cells.get(`${Math.floor(x / STEP)},${Math.floor(y / STEP)}`) ?? []).some((rings) => {
      let c = false;
      for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [a, b] = [r[i]!, r[j]!];
        if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
      }
      return c;
    });
  }

  build(out: Soup, ground: (x: number, y: number) => number, kerbW: number, C: Palette): void {
    const side: Rgb = [C.groundKerb[0] * 0.7, C.groundKerb[1] * 0.7, C.groundKerb[2] * 0.7];
    for (const rings of this.areas) {
      // a column at a time, then its cells: a long street is not gone through once for every cell of its box
      const [x0, x1] = range(rings[0]!, 0);
      for (let i = x0; i < x1; i++) {
        const column = slab(rings, 0, i * STEP);
        if (!column.length) continue;
        const [y0, y1] = range(column[0]!, 1);
        for (let j = y0; j < y1; j++) {
          const cell = slab(column, 1, j * STEP);
          if (!cell.length) continue;
          const k = `${i},${j}`, had = this.cells.get(k);
          if (had) had.push(cell); else this.cells.set(k, [cell]);
          const pts = cell.flat(), holes: number[] = [];
          let n = 0;
          for (const r of cell) { if (n) holes.push(n); n += r.length; }
          const at = (q: number) => [pts[q]![0], pts[q]![1], this.z(pts[q]![0], pts[q]![1])];
          const tris = earcut(pts.flat(), holes);
          for (let t = 0; t < tris.length; t += 3) out.tri(at(tris[t]!), at(tris[t + 1]!), at(tris[t + 2]!), C.road, UP);
        }
      }
      // the kerb a step lower outside the edge, and down into the ground; under the next area where two meet
      for (const ring of rings) {
        let sum = 0;
        ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length]!; sum += a[0] * b[1] - b[0] * a[1]; });
        const outward = (ring === rings[0] ? 1 : -1) * Math.sign(sum);
        ring.forEach((a, i) => {
          const b = ring[(i + 1) % ring.length]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
          const n: XY = [((b[1] - a[1]) / l) * outward, (-(b[0] - a[0]) / l) * outward];
          const parts = Math.max(1, Math.ceil(l / STEP));
          for (let k = 0; k < parts; k++) {
            const p = [k / parts, (k + 1) / parts].map((t): XY => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]) as [XY, XY];
            const z = p.map(([x, y]) => this.z(x, y) - KERB_DROP) as [number, number];
            const o = p.map(([x, y]): XY => [x + n[0] * kerbW, y + n[1] * kerbW]) as [XY, XY];
            const foot = o.map(([x, y], q) => Math.min(ground(x, y), z[q as 0 | 1]) - SKIRT) as [number, number];
            out.quad([...p[0], z[0]], [...p[1], z[1]], [...o[1], z[1]], [...o[0], z[0]], C.groundKerb, UP);
            out.quad([...o[0], z[0]], [...o[1], z[1]], [...o[1], foot[1]], [...o[0], foot[0]], side, [n[0], n[1], 0]);
          }
        });
      }
    }
  }
}
