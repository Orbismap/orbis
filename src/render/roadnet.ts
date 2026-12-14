// Turns the road lines of the OpenFreeMap tiles (as queried from the map) into what the street-scale rendering draws:
// smoothed lines with a real width, and marking lines (centre / lane dividers) that stop at junctions.
import type { Feature, FeatureCollection, LineString, MultiPolygon, Point, Polygon } from 'geojson';
import { widthsBeside } from './roadbeside';
import { hintMatcher, laneLines, turnsBefore, type Measured, type RoadHint } from './roadwidth';
import { ROAD_COLOURS } from './roadcolours';
import type { MarkKind } from './roadmarks';
import { clipToSquares, closeSeams, ownSquares, type TileId } from './roadtiles';
import { cutLine, junctionZones, localFrame, offsetLine, smooth, kerbStrips, lineLength, pathCrossings, pointAlong, snapNetwork, splitLine, takeFromStart, zebraStripes, type NetLine, type XY } from './roadgeom';

/** level from the OSM `layer` tag (and bridge/tunnel): -1 below ground (tunnel, underpass), 0 ground, 1 and 2 raised (bridges, stacked bridges) */
/** bridge: a `brunnel=bridge` way (not just a raised `layer`): Orbis Pro stands a 3D deck on it, which carries the surface and the markings, so the flat ones leave out `br` features */
export interface RawRoad { cls: string; oneway: number; level: number; coords: number[][]; bridge?: boolean; /** the tile it came from: only what lies in its square counts */ tile?: TileId }
/** mid: dash pattern of the centre line ('' none): a/b/c/d are rising dash lengths, s is solid */
export type Mid = '' | 'a' | 'b' | 'c' | 'd' | 's';
/** pth: 1 for footways and cycle ways (no kerb) */
export interface RoadProps { cls: string; rank: number; w: number; ow: number; mid: Mid; lv: number; pth: number; br: number }
export const PATH_CLASSES = ['foot', 'cycle', 'steps', 'ped'];
export type RoadFC = FeatureCollection<LineString, RoadProps>;
export type KerbFC = FeatureCollection<Polygon, { lv: number; c: string; br: number }>;
export type MarkFC = FeatureCollection<LineString, { mid: '' | MarkKind; lv: number; br: number }>;
/** The road network as it is drawn, by the flat map and by the 3D streets alike. */
export interface RoadNet {
  roads: RoadFC; marks: MarkFC; kerbs: KerbFC;
  arrows: FeatureCollection<Point, { rot: number; lv: number; br: number; k?: string }>;
  zebras: FeatureCollection<MultiPolygon, { lv: number; mid: number[]; br: number }>;
  /** measured carriageways (`roadsurvey.ts`): they lie over the streets, whose widths are estimates */
  areas: FeatureCollection<MultiPolygon, Record<string, never>>;
  /** the roads without the stretches a measured carriageway takes the place of, for the flat map (the 3D streets take their heights from the whole lines); none: `roads` */
  bare?: RoadFC;
}

/**
 * Widths in metres, kerb to kerb (so with the parking lanes): the tiles hold no `width` and no `lanes`. Set from the median of the
 * mapped widths in Berlin, a little under it for narrower streets elsewhere (`docs/research/09-strassen-rendering.md`).
 * `ow`: a oneway street of that class, where it differs; below primary it gets no centre line (a primary one is a carriageway of two lanes or more).
 */
const SPEC: Record<string, { rank: number; w: number; mid: Mid; ow?: number }> = {
  // footways, cycle ways, steps, pedestrian streets: drawn under the roads, without kerb or markings
  foot: { rank: 0, w: 1.8, mid: '' },
  cycle: { rank: 0, w: 2, mid: '' },
  steps: { rank: 0, w: 1.8, mid: '' },
  ped: { rank: 0, w: 4, mid: '' },
  service: { rank: 1, w: 3.5, mid: '' },
  link: { rank: 2, w: 5, mid: '' },
  minor: { rank: 3, w: 6.5, ow: 5.5, mid: 'd' },
  tertiary: { rank: 4, w: 9, ow: 6.5, mid: 'a' },
  secondary: { rank: 5, w: 10.5, ow: 8, mid: 'a' },
  primary: { rank: 6, w: 11, ow: 9, mid: 'b' },
  trunk: { rank: 7, w: 11, mid: 'c' },
  motorway: { rank: 8, w: 11.5, mid: 'c' },
};

/** The drawing class of an OpenFreeMap `transportation` feature, or undefined for everything that is not a street. */
export function roadClass(p: { class?: unknown; ramp?: unknown; subclass?: unknown }): string | undefined {
  const c = p.class;
  if (c === 'path' || c === 'track') {
    const sub = p.subclass;
    return sub === 'cycleway' ? 'cycle' : sub === 'steps' ? 'steps' : sub === 'pedestrian' ? 'ped' : 'foot';
  }
  if (c === 'pedestrian') return 'ped';
  if (c === 'motorway' || c === 'trunk' || c === 'primary' || c === 'secondary' || c === 'tertiary') return Number(p.ramp) === 1 ? 'link' : c;
  if (c === 'minor' || c === 'street' || c === 'street_limited') return 'minor';
  if (c === 'service') return 'service';
  return undefined;
}

export const roadSpec = (cls: string, oneway: number) => {
  const s = SPEC[cls]!;
  const narrow = oneway !== 0 ? s.ow : undefined;
  return { rank: s.rank, w: narrow ?? s.w, mid: narrow && s.rank < SPEC.primary!.rank ? ('' as Mid) : s.mid };
};

/** extra width of the kerb beyond the surface (metres): ground roads, and the middle of a bridge */
export const GROUND_KERB = 1, BRIDGE_KERB = 2.4;
/** kerb colours: normal road and bridge; the kerb blends from one to the other on the road leading to a bridge */
export const KERB_GROUND = ROAD_COLOURS.dark.kerb, KERB_BRIDGE = ROAD_COLOURS.dark.bridgeKerb;
const TAPER = 14;
/** a street's end lies this close to a bridge's (m) when it runs onto it; its width may differ from the deck's by BRIDGE_STEP_M at most */
const BRIDGE_END_M = 3, BRIDGE_STEP_M = 1.5;
/** a turn arrow's middle lies this far before the junction its lane leads to (m): the arrow is 3.2 m long */
const TURN_GAP_M = 6;
/** a street is cut where its width changes by more than this (m), at the junction there if one lies this near (m) */
const WIDTH_STEP_M = 1, WIDTH_CUT_REACH_M = 12;
/** junction zones along a line this close together (m) are one junction (a dual carriageway crossed: its two halves) */
const ONE_JUNCTION_M = 15;
/** turn arrows are left out where their lanes would come out narrower than this (m) */
const TURN_LANE_MIN_M = 2;
const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
export const lerpColour = (a: string, b: string, t: number) => `#${hex(a).map((v, i) => Math.round(v + (hex(b)[i]! - v) * t).toString(16).padStart(2, '0')).join('')}`;
const Q = 0.3;
const key = (a: XY, b: XY, cls: string) => {
  const p = `${Math.round(a[0] / Q)},${Math.round(a[1] / Q)}`, q = `${Math.round(b[0] / Q)},${Math.round(b[1] / Q)}`;
  return p < q ? `${cls}|${p}|${q}` : `${cls}|${q}|${p}`;
};

type Run = { r: RawRoad; pts: XY[]; spec: ReturnType<typeof roadSpec> };
const endKey = (p: XY) => `${Math.round(p[0] / Q)},${Math.round(p[1] / Q)}`;

/**
 * Joins pieces of the same road that meet end to end (tile borders, deduplicated parts, ways split at a node), so a bend
 * between two pieces is smoothed like any other bend instead of staying a hard corner with a gap. Only pieces of the same
 * class and level that meet exactly two at a place are joined; a oneway road is never turned around.
 */
export function mergeChains(runs: Run[]): Run[] {
  const lines: (Run | undefined)[] = runs.map((x) => ({ ...x, pts: [...x.pts] }));
  const at = new Map<string, number[]>();
  const put = (k: string, i: number) => { const l = at.get(k); if (l) l.push(i); else at.set(k, [i]); };
  lines.forEach((l, i) => { put(endKey(l!.pts[0]!), i); put(endKey(l!.pts[l!.pts.length - 1]!), i); });
  for (const [k, list] of [...at]) {
    // the list may have changed through earlier merges
    const cur = at.get(k);
    if (!cur || cur.length !== 2 || cur[0] === cur[1]) continue;
    const [ia, ib] = cur as [number, number];
    const a = lines[ia], b = lines[ib];
    if (!a || !b || a.r.cls !== b.r.cls || a.r.level !== b.r.level || !!a.r.bridge !== !!b.r.bridge || a.r.oneway !== b.r.oneway) continue;
    const aEnd = endKey(a.pts[a.pts.length - 1]!) === k, bStart = endKey(b.pts[0]!) === k;
    let pts: XY[];
    if (aEnd && bStart) pts = [...a.pts, ...b.pts.slice(1)];
    else if (!aEnd && !bStart) pts = [...b.pts, ...a.pts.slice(1)]; // a starts here, b ends here
    else if (a.r.oneway !== 0) continue; // would have to turn a oneway road around
    else if (aEnd) pts = [...a.pts, ...[...b.pts].reverse().slice(1)];
    else pts = [...[...a.pts].reverse(), ...b.pts.slice(1)];
    // the new ends: re-register under the merged line (a), drop b
    at.delete(k);
    const first = endKey(pts[0]!), last = endKey(pts[pts.length - 1]!);
    for (const key of [first, last]) {
      const l = at.get(key);
      if (l) at.set(key, l.map((i) => (i === ib ? ia : i)));
    }
    a.pts = pts;
    lines[ib] = undefined;
    void list;
  }
  return lines.filter((l): l is Run => !!l);
}

export function buildRoadNet(raw: RawRoad[], lon0: number, lat0: number, hints: readonly RoadHint[] = []): RoadNet {
  const fr = localFrame(lon0, lat0);
  // tiles overlap in their buffers: each keeps what lies in its own square (`roadtiles.ts`), the halves meet again at the border
  const squares = ownSquares(raw.flatMap((r) => (r.tile ? [r.tile] : [])));
  const pieces: { r: RawRoad; pts: XY[] }[] = [];
  const seams: Parameters<typeof closeSeams>[0][number][] = [];
  for (const r of raw) {
    if (!SPEC[r.cls] || r.coords.length < 2) continue;
    for (const part of r.tile ? clipToSquares(r.coords, squares(r.tile)) : [{ line: r.coords as XY[], cut: [] as XY[] }]) {
      const pts = part.line.map((c) => fr.to(c));
      const kind = `${r.cls}|${r.level}|${r.bridge ? 1 : 0}|${r.oneway}`;
      if (part.cut.includes(part.line[0]!)) seams.push({ line: pts, at: 'first', kind });
      if (part.cut.includes(part.line[part.line.length - 1]!)) seams.push({ line: pts, at: 'last', kind });
      pieces.push({ r, pts });
    }
  }
  closeSeams(seams);
  // a tile can still arrive twice (the same data at another overzoom): lines are cut where a segment was already seen
  const seen = new Set<string>();
  const runs: { r: RawRoad; pts: XY[]; spec: ReturnType<typeof roadSpec> }[] = [];
  for (const { r, pts } of pieces) {
    const spec = roadSpec(r.cls, r.oneway);
    let run: XY[] = [pts[0]!];
    const flush = () => { if (run.length >= 2 && lineLength(run) > 0.01) runs.push({ r, pts: run, spec }); };
    for (let i = 1; i < pts.length; i++) {
      const k = key(pts[i - 1]!, pts[i]!, r.cls);
      if (seen.has(k)) { flush(); run = [pts[i]!]; continue; }
      seen.add(k);
      run.push(pts[i]!);
    }
    flush();
  }
  const joined = mergeChains(runs);
  // junctions first (ends snapped onto the road they join, those places pinned), then the corners are rounded around them
  const snapped = snapNetwork(joined.map((x) => x.pts));
  const whole = joined.map((x, i) => ({ r: x.r, pts: smooth(snapped.lines[i]!, PATH_CLASSES.includes(x.r.cls) ? [1.2] : [14, 7], snapped.pinned[i]), spec: x.spec, m: undefined as Measured | undefined }));
  // what OpenStreetMap says of a street beats the width of its class; on a bridge too (its deck takes the same, `bruecken3d/roadwidths.ts`)
  const measured = hintMatcher(hints, fr.to), measuredRaised = hintMatcher(hints, fr.to, true);
  // A line of the tiles runs through many junctions and past bridges, and the street's width changes on the way: it is cut where the ways
  // OpenStreetMap maps beside it change their width, at the junction there if one is near (snapped: the same point in both lines), so the
  // step hides in it; otherwise where the way ends, as at a bridge, whose deck then meets a street of its own width
  const meets = new Map<string, number>();
  const spot = (p: XY) => `${p[0]},${p[1]}`;
  snapped.lines.forEach((l, i) => { if (!PATH_CLASSES.includes(joined[i]!.r.cls)) for (const k of new Set(l.map(spot))) meets.set(k, (meets.get(k) ?? 0) + 1); });
  const lines = !hints.length ? whole : whole.flatMap((l) => {
    if (PATH_CLASSES.includes(l.r.cls) || l.r.level !== 0 || l.r.bridge) return [l];
    const said = measured(l.pts, l.r.cls, l.spec.w).widths ?? [];
    const arc = [0];
    for (let k = 1; k < l.pts.length; k++) arc.push(arc[k - 1]! + Math.hypot(l.pts[k]![0] - l.pts[k - 1]![0], l.pts[k]![1] - l.pts[k - 1]![1]));
    const junctions = arc.filter((_, k) => k > 0 && k < l.pts.length - 1 && (meets.get(spot(l.pts[k]!)) ?? 0) > 1);
    const cuts: number[] = [];
    for (let j = 1; j < said.length; j++) {
      if (Math.abs(said[j]!.w - said[j - 1]!.w) <= WIDTH_STEP_M) continue;
      const s = (said[j]!.s + said[j - 1]!.s) / 2;
      const near = junctions.reduce<number | undefined>((best, x) => (Math.abs(x - s) <= WIDTH_CUT_REACH_M && (best === undefined || Math.abs(x - s) < Math.abs(best - s)) ? x : best), undefined);
      cuts.push(near ?? s);
    }
    if (!cuts.length) return [l];
    const pieces = splitLine(l.pts, cuts);
    const widths = pieces.map((pts) => measured(pts, l.r.cls, l.spec.w).w ?? l.spec.w);
    // stretches of about the same width stay one line
    const out: XY[][] = [pieces[0]!];
    let last = widths[0]!;
    for (let j = 1; j < pieces.length; j++) {
      if (Math.abs(widths[j]! - last) <= WIDTH_STEP_M) out[out.length - 1] = [...out[out.length - 1]!, ...pieces[j]!.slice(1)];
      else { out.push(pieces[j]!); last = widths[j]!; }
    }
    return out.map((pts) => ({ ...l, pts }));
  });
  for (const l of lines) {
    if (!hints.length || PATH_CLASSES.includes(l.r.cls) || !l.r.bridge || l.r.level < 1) continue;
    const w = measuredRaised(l.pts, l.r.cls, l.spec.w).w;
    if (w !== undefined) l.spec = { ...l.spec, w };
  }
  // so a street that runs onto a bridge does not change its width there by more than BRIDGE_STEP_M (a deck has one width along it)
  const deckEnds = lines.filter((l) => l.r.bridge && !PATH_CLASSES.includes(l.r.cls)).flatMap((l) => [l.pts[0]!, l.pts[l.pts.length - 1]!].map((p) => ({ p, w: l.spec.w })));
  const deckAt = (p: XY) => deckEnds.find((d) => Math.hypot(d.p[0] - p[0], d.p[1] - p[1]) < BRIDGE_END_M)?.w;
  for (const l of lines) {
    if (!hints.length || PATH_CLASSES.includes(l.r.cls) || l.r.level !== 0 || l.r.bridge) continue;
    const m = measured(l.pts, l.r.cls, l.spec.w);
    // one lane (or none painted) has no line in the middle, two and more have one, whatever the class or the oneway says
    const mid = m.lanes === undefined ? l.spec.mid : m.lanes < 2 ? '' : SPEC[l.r.cls]!.mid || l.spec.mid;
    let w = m.w ?? l.spec.w;
    for (const deck of [deckAt(l.pts[0]!), deckAt(l.pts[l.pts.length - 1]!)]) if (deck !== undefined) w = Math.max(deck - BRIDGE_STEP_M, Math.min(deck + BRIDGE_STEP_M, w));
    l.spec = { ...l.spec, w, mid };
    l.m = m;
  }
  // the two carriageways of a dual carriageway must not lie on each other: no wider than they are apart (`roadbeside.ts`)
  const beside = widthsBeside(lines.map((l) => ({ pts: l.pts, w: l.spec.w, level: l.r.level, takes: l.r.oneway !== 0 && !PATH_CLASSES.includes(l.r.cls) })));
  lines.forEach((l, i) => { l.spec = { ...l.spec, w: beside[i]! }; });
  // the lines between the lanes, where OpenStreetMap says how many there are (after the width is final: a narrowed carriageway has narrower lanes)
  const lanes = lines.map((l) => (l.m && l.spec.mid ? laneLines(l.r.oneway, l.m, l.spec.w) : undefined));
  const roads: Feature<LineString, RoadProps>[] = lines.map(({ r, pts, spec }) => ({
    type: 'Feature', geometry: { type: 'LineString', coordinates: pts.map(fr.from) },
    properties: { cls: r.cls, rank: spec.rank, w: spec.w, ow: r.oneway, mid: spec.mid, lv: r.level, pth: PATH_CLASSES.includes(r.cls) ? 1 : 0, br: r.bridge ? 1 : 0 },
  }));
  // footways do not interrupt the markings of the roads they cross
  const roadIdx: number[] = [];
  const net: NetLine[] = [];
  lines.forEach(({ r, pts, spec }, i) => { if (!PATH_CLASSES.includes(r.cls)) { roadIdx.push(i); net.push({ pts, hw: spec.w / 2, level: r.level }); } });
  const roadZones = junctionZones(net);
  // everything that stops the markings of a line: junctions, crossings and arrows (zones in metres along the line)
  const zonesAll = new Map<number, [number, number][]>();
  const addZone = (i: number, a: number, b: number) => { const z = zonesAll.get(i); if (z) z.push([a, b]); else zonesAll.set(i, [[a, b]]); };
  for (const [k, z] of roadZones) for (const [a, b] of z) addZone(roadIdx[k]!, a, b);
  // Bridge kerbs: full width along the whole bridge; the transition to the normal kerb (width and colour) lies on the road that
  // leads to the bridge, so it is found as the line that ends at the bridge end (a straight run-out when there is none).
  const ends = new Map<string, { li: number; atStart: boolean }[]>();
  const CELL = 4;
  const cellOf = (p: XY) => `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`;
  lines.forEach(({ r, pts }, li) => {
    if (PATH_CLASSES.includes(r.cls)) return;
    for (const [p, atStart] of [[pts[0]!, true], [pts[pts.length - 1]!, false]] as [XY, boolean][]) {
      const k = cellOf(p), l = ends.get(k);
      if (l) l.push({ li, atStart }); else ends.set(k, [{ li, atStart }]);
    }
  });
  const runOut = (li: number, e: XY, dir: XY): XY[] => {
    const me = lines[li]!;
    let best: { li: number; atStart: boolean } | undefined, bd = 3;
    const cx = Math.floor(e[0] / CELL), cy = Math.floor(e[1] / CELL);
    for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (const c of ends.get(`${x},${y}`) ?? []) {
      const o = lines[c.li]!;
      if (c.li === li || o.r.level >= me.r.level) continue;
      const q = c.atStart ? o.pts[0]! : o.pts[o.pts.length - 1]!;
      const d = Math.hypot(q[0] - e[0], q[1] - e[1]);
      if (d < bd) { bd = d; best = c; }
    }
    if (best) {
      const o = lines[best.li]!.pts;
      return takeFromStart(best.atStart ? o : [...o].reverse(), TAPER);
    }
    return [e, [e[0] + dir[0] * TAPER, e[1] + dir[1] * TAPER]];
  };
  const kerbs: Feature<Polygon, { lv: number; c: string; br: number }>[] = [];
  lines.forEach(({ r, pts, spec }, li) => {
    if (r.level < 1 || pts.length < 2 || PATH_CLASSES.includes(r.cls)) return;
    const unit = (a: XY, b: XY): XY => { const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; };
    const n = pts.length;
    const head = runOut(li, pts[0]!, unit(pts[1]!, pts[0]!)); // leads away from the bridge start
    const tail = runOut(li, pts[n - 1]!, unit(pts[n - 2]!, pts[n - 1]!));
    const center: XY[] = [...head.slice(1).reverse(), ...pts, ...tail.slice(1)];
    const from = lineLength([...head.slice(1).reverse(), pts[0]!]);
    const to = from + lineLength(pts);
    for (const q of kerbStrips(center, spec.w / 2, from, to, BRIDGE_KERB / 2, GROUND_KERB / 2, TAPER)) {
      kerbs.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [q.ring.map(fr.from)] }, properties: { lv: r.level, c: lerpColour(KERB_BRIDGE, KERB_GROUND, q.t), br: r.bridge ? 1 : 0 } });
    }
  });
  // Zebra crossings where a footway crosses a street on the same level, along the footway (the layer drops those that OpenStreetMap maps itself)
  const CROSSED = new Set(['minor', 'tertiary', 'secondary', 'primary', 'trunk']);
  const roadList = lines.map((l, i) => ({ l, i })).filter(({ l }) => CROSSED.has(l.r.cls));
  const footList = lines.filter((l) => l.r.cls === 'foot');
  const zebras: Feature<MultiPolygon, { lv: number; mid: number[]; br: number }>[] = [];
  for (const c of pathCrossings(footList.map((l) => ({ pts: l.pts, level: l.r.level })), roadList.map(({ l }) => ({ pts: l.pts, level: l.r.level })))) {
    const road = roadList[c.road]!.l;
    const stripes = zebraStripes(c.p, c.dir, c.tan, road.spec.w / 2);
    if (!stripes.length) continue;
    // the markings of the street stop around the crossing (the band reaches further along the street when the footway is slanted)
    const along = 1.5 + ((road.spec.w / 2) * Math.abs(c.dir[0] * c.tan[0] + c.dir[1] * c.tan[1])) / Math.max(0.3, Math.abs(c.dir[1] * c.tan[0] - c.dir[0] * c.tan[1])) + 0.8;
    addZone(roadList[c.road]!.i, c.roadS - along, c.roadS + along);
    zebras.push({ type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: stripes.map((p) => [[...p, p[0]!].map(fr.from)]) }, properties: { lv: road.r.level, mid: fr.from(c.p), br: road.r.bridge ? 1 : 0 } });
  }
  // Lane arrows, placed here (not by the renderer) so that they only appear where there is space: not at junctions, not on a crossing; and
  // the dashes of a centre line stop around a oneway arrow in the middle of the street.
  const arrows: Feature<Point, { rot: number; lv: number; br: number; k?: string }>[] = [];
  const ARROW_CLASSES = new Set(['primary', 'secondary', 'tertiary', 'minor']);
  const clear = (i: number, s: number, r: number) => !(zonesAll.get(i) ?? []).some(([a, b]) => a < s + r && b > s - r);
  /** an arrow at arc length `s` of line `i`, `o` metres left of its middle, pointing along the line (or back against it) */
  const arrowAt = (i: number, s: number, o: number, back: boolean, k?: string) => {
    const { r, pts } = lines[i]!;
    const at = pointAlong(pts, s);
    if (!at) return;
    const b = (at.bearing * Math.PI) / 180, left: XY = [-Math.cos(b), Math.sin(b)];
    const props = { rot: Math.round((at.bearing + (back ? 180 : 0)) % 360), lv: r.level, br: r.bridge ? 1 : 0, ...(k && k !== 's' ? { k } : {}) };
    arrows.push({ type: 'Feature', geometry: { type: 'Point', coordinates: fr.from([at.p[0] + left[0] * o, at.p[1] + left[1] * o]) }, properties: props });
  };
  // Turn arrows from `turn:lanes`, one in each lane a little before the junction the lanes lead to. The lanes there are often more than along
  // the rest of the street (a turning lane opens up): the lanes are those `turn:lanes` names, across the carriageway (a oneway street) or across
  // its half on the right; the lane lines are used where they are as many.
  const turnsAt = new Map<number, number[]>();
  const junctionsOf = new Map<number, [number, number][]>();
  // the zones of one junction overlap (one for each street that meets it), and a dual carriageway is crossed twice a few metres apart: one stretch each
  for (const [k, z] of roadZones) {
    const merged: [number, number][] = [];
    for (const [a, b] of [...z].sort((x, y) => x[0] - y[0])) {
      const last = merged[merged.length - 1];
      if (last && a <= last[1] + ONE_JUNCTION_M) last[1] = Math.max(last[1], b); else merged.push([a, b]);
    }
    junctionsOf.set(roadIdx[k]!, merged);
  }
  lines.forEach(({ r, pts, spec, m }, i) => {
    if (!m?.turns || r.level < 0 || PATH_CLASSES.includes(r.cls)) return;
    const lay = lanes[i];
    const total = lineLength(pts);
    // the lanes along the line are the rightmost of its middles, left to right as they are; the others, seen by the driver going back along
    // the line, run from its right to its left
    const along = lay ? lay.centres.slice(lay.centres.length - lay.along) : [], against = lay ? lay.centres.slice(0, lay.centres.length - lay.along).reverse() : [];
    for (const [a, b] of junctionsOf.get(i) ?? []) {
      for (const back of [false, true]) {
        if (back ? r.oneway > 0 : r.oneway < 0) continue;
        const list = turnsBefore(m.turns, [a, b], !back);
        if (!list?.some((k) => k)) continue;
        // where nothing is in the way: a zebra crossing just before the junction has the arrows behind it
        let s = NaN;
        for (let d = TURN_GAP_M; d <= TURN_GAP_M + 20 && Number.isNaN(s); d += 2) {
          const at = back ? b + d : a - d;
          if (at >= 3 && at <= total - 3 && clear(i, at, 2)) s = at;
        }
        if (Number.isNaN(s)) continue;
        const mine = back ? against : along;
        const n = list.length, side = r.oneway !== 0 ? spec.w : spec.w / 2, lane = side / n;
        if (mine.length !== n && lane < TURN_LANE_MIN_M) continue;
        // left of the line's middle: the lanes from the driver's left; going back along the line, its left is the driver's right
        const across = (j: number) => (r.oneway !== 0 ? side / 2 - (j + 0.5) * lane : -(j + 0.5) * lane) * (back ? -1 : 1);
        list.forEach((k, j) => { if (k) arrowAt(i, s, mine.length === n ? mine[j]! : across(j), back, k); });
        turnsAt.set(i, [...(turnsAt.get(i) ?? []), s]);
      }
    }
  });
  // Oneway arrows along the street, out of the way of the turn arrows; one in each lane where they are known
  lines.forEach(({ r, pts }, i) => {
    if (r.oneway === 0 || r.level < 0 || !ARROW_CLASSES.has(r.cls)) return;
    const total = lineLength(pts);
    for (let s = Math.min(18, total / 2); s < total - 6; s += 36) {
      if (!clear(i, s, 2.6) || (turnsAt.get(i) ?? []).some((t) => Math.abs(t - s) < 12)) continue;
      const lay = lanes[i];
      // the lines between the lanes run on beside the arrows; a centre line stops around one in the middle
      if (!lay) addZone(i, s - 2.4, s + 2.4);
      for (const o of lay?.centres ?? [0]) arrowAt(i, s, o, r.oneway < 0);
    }
  });
  const marks: MarkFC['features'] = [];
  lines.forEach(({ r: r0, pts, spec }, i) => {
    if (!spec.mid || r0.level < 0) return;
    const parts = cutLine(pts, zonesAll.get(i) ?? [], 3);
    const lay = lanes[i]?.lines ?? [{ at: 0, centre: false }];
    for (const { at, centre } of lay) {
      // between the directions of a street of three lanes and more the line is solid (no overtaking across it), as German streets have it
      const props = { mid: centre && lay.length >= 2 ? ('s' as const) : spec.mid, lv: r0.level, br: r0.bridge ? 1 : 0 };
      for (const part of parts) marks.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: (at ? offsetLine(part, at) : part).map(fr.from) }, properties: props });
    }
  });
  return { areas: { type: 'FeatureCollection', features: [] }, arrows: { type: 'FeatureCollection', features: arrows }, zebras: { type: 'FeatureCollection', features: zebras }, kerbs: { type: 'FeatureCollection', features: kerbs }, roads: { type: 'FeatureCollection', features: roads }, marks: { type: 'FeatureCollection', features: marks } };
}
