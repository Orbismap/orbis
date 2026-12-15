// Puts surveyed streets into the road network: where a carriageway was measured, its outline, lines, arrows and stripes take the place of what the network
// estimates from OpenStreetMap there, in the same form. So what draws the network (the flat map, the 3D streets) does not know where a marking comes from.
// A survey knows no levels: around a bridge the network keeps its own (the survey's lines would lie on the deck and under it), and so it does along a tunnel (the
// survey car drove through it) where no street runs on the ground over it.
import type { Feature, MultiPolygon } from 'geojson';
import polygonClipping, { type Polygon as Rings } from 'polygon-clipping';
import type { RoadNet } from './roadnet';
import { localFrame, type XY } from './roadgeom';
import type { MarkKind } from './roadmarks';

export interface SurveyTile {
  areas: number[][][][];
  marks: { k: MarkKind; line: number[][] }[];
  arrows: { k: string; rot: number; at: number[] }[];
  /** the bars of one crossing or hatched area, a ring each */
  stripes: number[][][][];
}
export const NO_SURVEY: SurveyTile = { areas: [], marks: [], arrows: [], stripes: [] };

/** the network keeps its own markings this far beside a bridge or a tunnel (m) */
const SIDE_M = 4;
/** an estimated line is cut to whole pieces of this length (m) */
const STEP_M = 2;
/** a shorter rest of an estimated line is not drawn (m) */
const REST_M = 3;
/** the arrows that only say "oneway" stay where no arrow is painted this near (m): the map tells it, the street may not */
const PAINTED_NEAR_M = 40;
/** an estimated marking beside a measured carriageway goes too (its street was taken for wider): within this of it (m), a line and an arrow */
const LINE_BESIDE_M = 3, ARROW_BESIDE_M = 7;
const CELL = 40;

/** things in a grid by the box they fill */
class Boxes<T> {
  private cells = new Map<string, T[]>();
  add(t: T, pts: readonly XY[], pad = 0) {
    const [x0, y0, x1, y1] = spanOf(pts);
    for (let i = Math.floor((x0 - pad) / CELL); i <= Math.floor((x1 + pad) / CELL); i++) for (let j = Math.floor((y0 - pad) / CELL); j <= Math.floor((y1 + pad) / CELL); j++) {
      const k = `${i},${j}`, l = this.cells.get(k);
      if (l) l.push(t); else this.cells.set(k, [t]);
    }
  }
  at([x, y]: XY): readonly T[] { return this.cells.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) ?? []; }
  /** all things in the cells of a box */
  in(pts: readonly XY[]): Set<T> {
    const out = new Set<T>();
    const [x0, y0, x1, y1] = spanOf(pts);
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(y0 / CELL); j <= Math.floor(y1 / CELL); j++) for (const t of this.cells.get(`${i},${j}`) ?? []) out.add(t);
    return out;
  }
}

type Span = readonly [x0: number, y0: number, x1: number, y1: number];
const spanOf = (pts: readonly XY[]): Span => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [x0, y0, x1, y1];
};

/** A measured carriageway to ask points of: its edges sorted into bands, since every road of the view is asked about every few metres. */
class Surface {
  private static BAND = 4;
  readonly span: Span;
  private bands: (readonly [XY, XY])[][];
  constructor(rings: readonly XY[][]) {
    this.span = spanOf(rings[0]!);
    const band = (y: number) => Math.floor((y - this.span[1]) / Surface.BAND);
    this.bands = Array.from({ length: band(this.span[3]) + 1 }, () => []);
    for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const a = r[i]!, b = r[j]!;
      if (a[1] === b[1]) continue;
      for (let k = Math.max(0, band(Math.min(a[1], b[1]))); k <= Math.min(this.bands.length - 1, band(Math.max(a[1], b[1]))); k++) this.bands[k]!.push([a, b]);
    }
  }
  /** even-odd over all rings: holes count */
  has([x, y]: XY): boolean {
    const [x0, y0, x1, y1] = this.span;
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    let c = false;
    for (const [a, b] of this.bands[Math.floor((y - y0) / Surface.BAND)]!) if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    return c;
  }
}

/** The pieces of a line where `keep` holds, asked every STEP_M. */
function partsOf(line: readonly XY[], keep: (p: XY) => boolean, shortest: number): XY[][] {
  const out: XY[][] = [];
  let run: XY[] = [], length = 0, all = true;
  const flush = () => { if (run.length >= 2 && length >= shortest) out.push(run); run = []; length = 0; };
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!, b = line[i + 1]!, d = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(d / STEP_M));
    for (let k = 0; k < n; k++) {
      const at = (t: number): XY => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (!keep(at((k + 0.5) / n))) { flush(); all = false; continue; }
      if (!run.length) run.push(at(k / n));
      run.push(at((k + 1) / n));
      length += d / n;
    }
  }
  flush();
  // untouched: the line as it was, without the points in between
  return all ? [line as XY[]] : out;
}

export function withSurvey(net: RoadNet, survey: SurveyTile, lon0: number, lat0: number): RoadNet {
  if (!survey.areas.length) return net;
  const fr = localFrame(lon0, lat0);
  interface Piece { a: XY; b: XY; half: number }
  const bridges = new Boxes<Piece>(), tunnels = new Boxes<Piece>(), streets = new Boxes<Piece>();
  for (const f of net.roads.features) {
    const { lv, pth, w } = f.properties;
    if (lv === 0 && pth) continue;
    const into = lv > 0 ? bridges : lv < 0 ? tunnels : streets;
    const pts = f.geometry.coordinates.map((c) => fr.to(c)), half = w / 2 + SIDE_M;
    for (let i = 0; i + 1 < pts.length; i++) into.add({ a: pts[i]!, b: pts[i + 1]!, half }, [pts[i]!, pts[i + 1]!], half);
  }
  const along = (of: Boxes<Piece>, p: XY) => of.at(p).some(({ a, b, half }) => {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t) < half;
  });
  /** a place whose markings may be those of another level */
  const offGround = (p: XY) => along(bridges, p) || (along(tunnels, p) && !along(streets, p));
  /** a piece of a street as wide as its corridor, and a little longer than it is, so that the pieces of a bend meet */
  const corridor = ({ a, b, half }: Piece): Rings => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u: XY = [((b[0] - a[0]) / l) * half, ((b[1] - a[1]) / l) * half], e = 0.2;
    return [[[a[0] - u[0] * e - u[1], a[1] - u[1] * e + u[0]], [b[0] + u[0] * e - u[1], b[1] + u[1] * e + u[0]], [b[0] + u[0] * e + u[1], b[1] + u[1] * e - u[0]], [a[0] - u[0] * e + u[1], a[1] - u[1] * e - u[0]]]];
  };
  // the carriageway, without what a bridge carries or covers and what lies in a tunnel
  const surfaces: XY[][][] = [];
  for (const area of survey.areas) {
    const rings = area.map((r) => r.map((c) => fr.to(c)));
    const [x0, y0, x1, y1] = spanOf(rings[0]!);
    /** the corridors that can touch it */
    const near = (of: Boxes<Piece>) => [...of.in(rings[0]!)].map(corridor).filter((c) => { const [u0, v0, u1, v1] = spanOf(c[0]!); return u0 <= x1 && u1 >= x0 && v0 <= y1 && v1 >= y0; });
    const over = near(bridges), under = near(tunnels);
    if (!over.length && !under.length) { surfaces.push(rings); continue; }
    // a shape the clipper cannot take is left to the network
    try {
      const above = under.length ? near(streets) : [];
      const below = under.length ? polygonClipping.difference(under, ...above) : [];
      for (const p of polygonClipping.difference(rings as Rings, ...over, ...(below.length ? [below] : []))) surfaces.push(p as XY[][]);
    } catch { /* left out */ }
  }
  const areas = new Boxes<Surface>();
  for (const rings of surfaces) areas.add(new Surface(rings), rings[0]!);
  const surveyed = (p: XY) => areas.at(p).some((area) => area.has(p)) && !offGround(p);
  /** on a measured carriageway or this near one */
  const beside = (p: XY, r: number) => surveyed(p) || [0, 1, 2, 3, 4, 5, 6, 7].some((k) => surveyed([p[0] + r * Math.cos((k * Math.PI) / 4), p[1] + r * Math.sin((k * Math.PI) / 4)]));
  const ground = (p: { lv: number; br: number }) => p.lv === 0 && !p.br;
  const line = (pts: readonly XY[]) => ({ type: 'LineString' as const, coordinates: pts.map((p) => fr.from(p)) });

  const painted = survey.arrows.map((a) => ({ ...a, p: fr.to(a.at) })).filter((a) => !offGround(a.p));
  const near = new Boxes<XY>();
  for (const a of painted) near.add(a.p, [a.p], PAINTED_NEAR_M);
  const marks: RoadNet['marks']['features'] = net.marks.features.flatMap((f) => (ground(f.properties)
    ? partsOf(f.geometry.coordinates.map((c) => fr.to(c)), (p) => !beside(p, LINE_BESIDE_M), REST_M).map((pts) => ({ ...f, geometry: line(pts) })) : [f]));
  for (const m of survey.marks) for (const pts of partsOf(m.line.map((c) => fr.to(c)), (p) => !offGround(p), 0)) marks.push({ type: 'Feature', geometry: line(pts), properties: { mid: m.k, lv: 0, br: 0 } });
  const arrows: RoadNet['arrows']['features'] = net.arrows.features.filter((f) => {
    const p = fr.to(f.geometry.coordinates);
    if (!ground(f.properties) || !beside(p, ARROW_BESIDE_M)) return true;
    return !f.properties.k && surveyed(p) && !near.at(p).some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < PAINTED_NEAR_M);
  });
  for (const a of painted) arrows.push({ type: 'Feature', geometry: { type: 'Point', coordinates: a.at }, properties: { rot: a.rot, lv: 0, br: 0, ...(a.k === 's' ? {} : { k: a.k }) } });
  const zebras: RoadNet['zebras']['features'] = net.zebras.features.filter((f) => !ground(f.properties) || !surveyed(fr.to(f.properties.mid)));
  for (const bars of survey.stripes) {
    const mid = bars[0]?.[0];
    if (mid && !offGround(fr.to(mid))) zebras.push({ type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: bars.map((r) => [r]) } as MultiPolygon, properties: { lv: 0, mid, br: 0 } });
  }
  // the estimated road goes where it runs on a measured one: their widths differ, and both edges would show
  const bare: RoadNet['roads']['features'] = net.roads.features.flatMap((f) => (ground(f.properties) && !f.properties.pth
    ? partsOf(f.geometry.coordinates.map((c) => fr.to(c)), (p) => !surveyed(p), 0).map((pts) => ({ ...f, geometry: line(pts) })) : [f]));
  const areasOut: Feature<MultiPolygon, Record<string, never>>[] = surfaces.map((rings) => ({ type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: [rings.map((r) => r.map((p) => fr.from(p)))] }, properties: {} }));
  return { ...net, marks: { ...net.marks, features: marks }, arrows: { ...net.arrows, features: arrows }, zebras: { ...net.zebras, features: zebras }, areas: { type: 'FeatureCollection', features: areasOut }, bare: { type: 'FeatureCollection', features: bare } };
}
