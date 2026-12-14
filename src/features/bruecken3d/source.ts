// Bridges and tunnels for Orbis Pro's 3D stage (`start.ts` runs it): the bridges and tunnels of the loaded
// OpenFreeMap tiles (`transportation`, `brunnel=bridge|tunnel`) are joined across tile borders and published as `BridgeSample`s;
// `pro/bruecken/` stands a deck on each bridge (surface and centre line on it) and a portal at each end of a tunnel that comes up to the ground.
import type { BridgeSample } from '../../ext/types';
import type { Box } from '../../map/view-reach';
import { roadClass, roadSpec, PATH_CLASSES } from '../../render/roadnet';
import { endKey, joinPieces, type LngLat } from './chains';
import { footprintOf, footprintsByGroup, footprintsOfTunnels, type MultiPolygon } from './footprint';
import { attachHints } from './hint-attach';
import { DECK_KERBS_M, roadWidths } from './roadwidths';
import type { HintTile } from './hints';
import { bridgeGroups, lineKey } from './groups';
import { isStreetTrack, offRoad, type RoadDeck } from './streettracks';
import { tileKey, tilesOfGroup, type Feature, type TileData } from './tiles';
import { approachAt, bridgeNeeds, CLEARANCE, frameAt, LineIndex, waterIndex, type UnderLine, type WaterArea } from './under';

const MAX_BRIDGES = 600;
/** a group that stands on more tiles than this is not built (a bridge across a bay: its tiles are not asked for) */
const MAX_GROUP_TILES = 12;
const RAIL_WIDTH_M = 4.6;
/** a tunnel shorter than this has no portal worth building (an underpass under a platform) */
const MIN_TUNNEL_M = 25;


type Kind = BridgeSample['kind'];
interface LineGroup { cycle: boolean; kind: Kind; layer: number; widthM: number; mid: BridgeSample['mid']; tunnel: boolean; pieces: LngLat[][]; cls?: string; /** tram tracks: they may lie on a road's deck (`streettracks.ts`) */ street: boolean }

/** The kind, deck width and centre line pattern of a `transportation` feature, or null for what is not modelled (ferries, aerialways, subway tunnels, footway tunnels …). */
/** `cls`: a road's drawing class (`render/roadnet.ts`) */
export function bridgeLook(p: Record<string, unknown>, tunnel = false): { kind: Kind; widthM: number; mid: BridgeSample['mid']; cycle: boolean; cls?: string } | null {
  // a subway runs under the city for kilometres: its mouths are few and not what the layer is about
  if (p.class === 'transit') return tunnel ? null : { kind: 'rail', widthM: RAIL_WIDTH_M, mid: '', cycle: false };
  if (p.class === 'rail') return { kind: 'rail', widthM: RAIL_WIDTH_M, mid: '', cycle: false };
  const cls = roadClass(p);
  if (!cls) return null;
  const oneway = Number(p.oneway) || 0;
  const spec = roadSpec(cls, oneway);
  if (PATH_CLASSES.includes(cls)) return tunnel ? null : { kind: 'path', widthM: Math.max(2.8, spec.w + 0.8), mid: '', cycle: cls === 'cycle' };
  return { kind: 'road', widthM: spec.w + DECK_KERBS_M, mid: spec.mid, cycle: false, cls };
}

const partsOf = (f: Feature): LngLat[][] =>
  (f.geometry.type === 'LineString' ? [f.geometry.coordinates as number[][]] : f.geometry.type === 'MultiLineString' ? (f.geometry.coordinates as number[][][]) : [])
    .map((part) => part.map((c) => [c[0]!, c[1]!] as LngLat));

/** The lines at ground level by their ends (key per end, each line as it is): a tunnel has a portal where one of them meets its end, a bridge rests on the ground there and its ramp runs along it. */
export function groundEnds(features: readonly Feature[]): Map<string, LngLat[][]> {
  const ends = new Map<string, LngLat[][]>();
  const add = (k: string, part: LngLat[]) => (ends.get(k) ?? ends.set(k, []).get(k)!).push(part);
  for (const f of features) for (const part of partsOf(f)) if (part.length >= 2) { add(endKey(part[0]!), part); add(endKey(part[part.length - 1]!), part); }
  // in an order of their own, not that of the tiles: the ramp follows the first that goes on straightest
  for (const lines of ends.values()) lines.sort((a, b) => { const [x, y] = [lineKey(a), lineKey(b)]; return x < y ? -1 : x > y ? 1 : 0; });
  return ends;
}

/** The roads, railways and paths at ground level, with the headroom a bridge over them needs. */
export function groundLines(features: readonly Feature[]): UnderLine[] {
  const out: UnderLine[] = [];
  for (const f of features) {
    const p = f.properties ?? {};
    const look = bridgeLook(p);
    if (!look) continue;
    for (const line of partsOf(f)) out.push({ line, clr: CLEARANCE[look.kind] });
  }
  return out;
}

/** Rivers, canals, brooks and ditches (the lines of `waterway`): a bridge over them needs headroom. */
export function waterwayLines(features: readonly Feature[]): UnderLine[] {
  const out: UnderLine[] = [];
  for (const f of features) {
    const c = f.properties?.class;
    const clr = c === 'river' || c === 'canal' ? CLEARANCE.river : CLEARANCE.stream;
    for (const line of partsOf(f)) out.push({ line, clr, water: true });
  }
  return out;
}

/** The areas of `water` (lakes, rivers, the sea), each as its rings. */
export function waterAreas(features: readonly Feature[]): WaterArea[] {
  const out: WaterArea[] = [];
  for (const f of features) {
    const g = f.geometry;
    const polys = g.type === 'Polygon' ? [g.coordinates as number[][][]] : g.type === 'MultiPolygon' ? (g.coordinates as number[][][][]) : [];
    for (const poly of polys) out.push(poly.map((ring) => ring.map((c) => [c[0]!, c[1]!] as LngLat)));
  }
  return out;
}

/** what lies under the bridges: the ground lines and the water of the loaded tiles */
export interface Under { lines?: readonly UnderLine[]; water?: readonly WaterArea[]; areas?: readonly LngLat[][] }

/** the bridges and tunnels of the features, joined and linked to each other and to the ground: all of them, with nothing yet of what lies under them */
function linkedBridges(features: readonly Feature[], ground: ReadonlyMap<string, readonly LngLat[][]>, skipped: LngLat[][] = [], classes?: Map<BridgeSample, string>): BridgeSample[] {
  const groups = new Map<string, LineGroup>();
  const roads: RoadDeck[] = [];
  for (const f of features) {
    const p = f.properties ?? {};
    const tunnel = p.brunnel === 'tunnel';
    const look = bridgeLook(p, tunnel);
    if (!look) { if (tunnel) skipped.push(...partsOf(f)); continue; }
    const layer = tunnel ? Math.min(-1, Math.round(Number(p.layer)) || -1) : Math.max(1, Math.round(Number(p.layer)) || 1);
    const street = !tunnel && isStreetTrack(p);
    const k = `${look.kind}|${layer}|${look.widthM}|${look.mid}|${tunnel}|${look.cycle ? 'c' : ''}${street ? 't' : ''}`;
    const g = groups.get(k) ?? { ...look, layer, tunnel, street, pieces: [] };
    groups.set(k, g);
    const parts = partsOf(f);
    g.pieces.push(...parts);
    if (look.kind === 'road' && !tunnel) for (const line of parts) roads.push({ line, half: look.widthM / 2, layer });
  }
  const all: BridgeSample[] = [];
  for (const g of groups.values()) {
    for (const joined of joinPieces(g.pieces).flatMap((l) => (g.street ? offRoad(l, g.layer, roads) : [l]))) {
      // the same line whatever tile it was read from or walked from: its points on the grid of 1e-7 degrees (the ends are keyed by it), the end that is
      // the smaller first
      const line = joined.map((c) => [Math.round(c[0] * 1e7) / 1e7, Math.round(c[1] * 1e7) / 1e7] as LngLat);
      const dLng = line[line.length - 1]![0] - line[0]![0], dLat = line[line.length - 1]![1] - line[0]![1];
      if (dLng < 0 || (dLng === 0 && dLat < 0)) line.reverse();
      const a = line[0]!, z = line[line.length - 1]!;
      const portals: [boolean, boolean] = g.tunnel ? [ground.has(endKey(a)), ground.has(endKey(z))] : [false, false];
      // a tunnel nobody sees come out of the ground has nothing to draw
      if (g.tunnel && !portals[0] && !portals[1]) { skipped.push(joined); continue; }
      const sample: BridgeSample = {
        // both ends: two ways that fork from one node and have as many points are two bridges
        id: `${g.tunnel ? 't' : 'b'}${g.kind}${g.layer}:${Math.round(a[0] * 1e5)},${Math.round(a[1] * 1e5)}:${Math.round(z[0] * 1e5)},${Math.round(z[1] * 1e5)}:${line.length}`,
        group: '', line, kind: g.kind, widthM: g.widthM, layer: g.layer, mid: g.mid, tunnel: g.tunnel, portals, grounded: [false, false], joins: [[], []], needs: [], approach: [null, null], area: null, ...(g.cycle ? { cycle: true } : {}),
      };
      all.push(sample);
      if (g.cls) classes?.set(sample, g.cls);
    }
  }
  // an id is one bridge: where two still come out the same (ways laid over each other), the later ones are numbered
  const taken = new Map<string, number>();
  for (const b of all) {
    const n = taken.get(b.id) ?? 0;
    taken.set(b.id, n + 1);
    if (n) b.id = `${b.id}#${n}`;
  }
  linkBridges(all, ground);
  return all;
}

/** the frames the headroom and the ramps are worked out in are those of a latitude rounded to 1/FRAME_STEP degrees (the index of the lines under is built once for each) */
const FRAME_STEP = 100;

/** a group of bridges as `groupBridges` makes it: `tiles` it stands on, `filled` when what lies under it and the ramps are worked out */
interface Whole { id: string; members: BridgeSample[]; tiles?: [number, number][]; filled?: boolean }
/** the bridges of a set of tiles, grouped, with what is needed to work out what is under each group: the part of a scan that does not depend on the view */
export interface Grouped {
  groups: Whole[];
  ground: ReadonlyMap<string, readonly LngLat[][]>;
  under: Under;
  /** the keys of the ends of all bridges: a ramp stops at one */
  stops: ReadonlySet<string>;
  water: ReturnType<typeof waterIndex> | null;
  /** the index of the lines under, for each frame (see FRAME_STEP) */
  frames: Map<number, { kx: number; ky: number; lines: LineIndex | null }>;
  /** the tunnels the extension does not model (a footway, a tunnel nobody sees come out of the ground): their lines, their flat copy stays */
  skipped: LngLat[][];
}

/**
 * Bridges and tunnels of tile features, grouped by what hangs together (`bridgeGroups`): all of them, whatever the view. `ground` are the lines at
 * ground level by their ends (portals, the ground ends of bridges, the ramps). What lies under a group is worked out when it is first selected.
 */
export function groupBridges(features: readonly Feature[], ground: ReadonlyMap<string, readonly LngLat[][]> = new Map(), under: Under = {}, hints: readonly HintTile[] = []): Grouped {
  const skipped: LngLat[][] = [];
  const classes = new Map<BridgeSample, string>();
  const all = linkedBridges(features, ground, skipped, classes);
  attachHints(all, hints);
  roadWidths(all, hints.flatMap((t) => t.roads ?? []), classes);
  const groups = bridgeGroups(all);
  for (const g of groups) for (const b of g.members) b.group = g.id;
  return {
    groups, ground, under, skipped, frames: new Map(), water: under.water?.length ? waterIndex(under.water) : null,
    stops: new Set(all.filter((b) => !b.tunnel).flatMap((b) => [endKey(b.line[0]!), endKey(b.line[b.line.length - 1]!)])),
  };
}

/**
 * The groups of which a piece is near the box, as far as they are whole: a long bridge whose middle is in view is built from end to end, with its
 * other carriageway and its sidewalks. `loaded` are the tiles there are (their `tileKey`s): a group whose tiles (`tilesOfGroup`) are not all there is
 * left out and its missing tiles are asked for in `more` (not asked for, when it would take too many). Without `loaded` every group counts as whole.
 */
export function selectBridges(g: Grouped, box: Box, loaded?: ReadonlySet<string>): { shown: BridgeSample[]; more: [number, number][] } {
  const near = (b: BridgeSample) => b.line.some((c) => c[0] >= box[0] && c[0] <= box[2] && c[1] >= box[1] && c[1] <= box[3]);
  const more = new Map<string, [number, number]>();
  const whole: { w: Whole; d: number }[] = [];
  const [cx, cy] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const k = Math.cos((cy * Math.PI) / 180);
  for (const w of g.groups) {
    if (!w.members.some(near)) continue;
    const tiles = (w.tiles ??= tilesOfGroup(w.members));
    const missing = loaded ? tiles.filter(([x, y]) => !loaded.has(tileKey(x, y))) : [];
    if (missing.length) {
      if (tiles.length <= MAX_GROUP_TILES) for (const t of missing) more.set(tileKey(t[0], t[1]), t);
      continue;
    }
    // how near the middle of the box (for the cap below; degrees of longitude are scaled to latitude's)
    whole.push({ w, d: Math.min(...w.members.flatMap((b) => b.line.map((c) => Math.hypot((c[0] - cx) * k, c[1] - cy)))) });
  }
  // the groups nearest to the middle of the view first, up to the cap; a group is kept whole or left out
  whole.sort((a, b) => a.d - b.d || (a.w.id < b.w.id ? -1 : 1));
  const kept: Whole[] = [];
  let count = 0;
  for (const { w } of whole) if (count + w.members.length <= MAX_BRIDGES) { kept.push(w); count += w.members.length; }
  kept.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const w of kept) if (!w.filled) { fillUnder(g, w.members); w.filled = true; }
  return { shown: kept.flatMap((w) => w.members), more: [...more.values()] };
}

/** what is under the bridges of a group, and the roads that go on from their ends: in a frame of its own (anchored at its first piece), so that it is the same whichever groups are with it */
function fillUnder(g: Grouped, members: BridgeSample[]) {
  const bridges = members.filter((b) => !b.tunnel);
  if (!bridges.length) return;
  const { under, ground } = g;
  const band = Math.round(bridges[0]!.line[0]![1] * FRAME_STEP);
  let frame = g.frames.get(band);
  if (!frame) {
    const { kx, ky } = frameAt(band / FRAME_STEP);
    frame = { kx, ky, lines: under.lines?.length ? new LineIndex(under.lines, kx, ky) : null };
    g.frames.set(band, frame);
  }
  const needs = bridgeNeeds(bridges, frame.lines, g.water, frame.kx, frame.ky);
  for (const b of bridges) {
    b.area = areaOf(b.line, under.areas ?? []);
    b.needs = (needs.get(b.id) ?? []).sort((x, y) => x.from - y.from || x.to - y.to || x.clr - y.clr || (x.on < y.on ? -1 : x.on > y.on ? 1 : 0));
    b.approach = [b.grounded[0] ? approachAt(b.line, 0, ground, frame.kx, frame.ky, g.stops) : null, b.grounded[1] ? approachAt(b.line, 1, ground, frame.kx, frame.ky, g.stops) : null];
  }
}

/** The groups near the box and whole (see `groupBridges`, `selectBridges`). */
export function collectBridges(features: readonly Feature[], box: Box, ground: ReadonlyMap<string, readonly LngLat[][]> = new Map(), under: Under = {}, loaded?: ReadonlySet<string>): { shown: BridgeSample[]; more: [number, number][] } {
  return selectBridges(groupBridges(features, ground, under), box, loaded);
}

/** Samples from tile features: see `collectBridges` (every group counts as whole). */
export function bridgeSamples(features: readonly Feature[], box: Box, ground: ReadonlyMap<string, readonly LngLat[][]> = new Map(), under: Under = {}): BridgeSample[] {
  return collectBridges(features, box, ground, under).shown;
}

/**
 * Sets `grounded` and `joins` of the bridges: whether an end meets a road or track at ground level, and which other bridges meet it. A long bridge is
 * mapped in several ways (spans, approaches) that the deck runs on through; only its ends at the ground rest on the ground.
 */
export function linkBridges(samples: BridgeSample[], ground: ReadonlyMap<string, unknown> | ReadonlySet<string>): void {
  const at = new Map<string, { s: BridgeSample; end: 0 | 1 }[]>();
  for (const s of samples) {
    if (s.tunnel) continue;
    ([0, 1] as const).forEach((end) => {
      const k = endKey(end === 0 ? s.line[0]! : s.line[s.line.length - 1]!);
      (at.get(k) ?? at.set(k, []).get(k)!).push({ s, end });
    });
  }
  for (const [k, ends] of at) {
    for (const { s, end } of ends) {
      s.grounded[end] = ground.has(k);
      s.joins[end] = ends.filter((o) => o.s !== s).map((o) => ({ id: o.s.id, end: o.end })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : a.end - b.end));
    }
  }
}

/** The outline of the bridge area the middle of a bridge's line lies in (the half way point by length), or null. */
export function areaOf(line: readonly LngLat[], areas: readonly LngLat[][]): [number, number][] | null {
  if (!areas.length || line.length < 2) return null;
  const k = Math.cos((line[0]![1] * Math.PI) / 180);
  const seg = line.slice(1).map((c, i) => Math.hypot((c[0] - line[i]![0]) * k, c[1] - line[i]![1]));
  let half = seg.reduce((a, b) => a + b, 0) / 2;
  let mid: LngLat = line[0]!;
  for (let i = 0; i < seg.length; i++) {
    if (half <= seg[i]!) { const t = seg[i]! ? half / seg[i]! : 0; mid = [line[i]![0] + (line[i + 1]![0] - line[i]![0]) * t, line[i]![1] + (line[i + 1]![1] - line[i]![1]) * t]; break; }
    half -= seg[i]!;
  }
  for (const ring of areas) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]!, [xj, yj] = ring[j]!;
      if (yi > mid[1] !== yj > mid[1] && mid[0] < ((xj - xi) * (mid[1] - yi)) / (yj - yi) + xi) inside = !inside;
    }
    if (inside) return ring.map((c) => [c[0], c[1]]);
  }
  return null;
}

/**
 * a tile that is loaded: its place in the zoom-14 grid and what of it the bridges need. `hints` are the hint tiles' (`hints.ts`) of the same place:
 * undefined where there are no hint tiles at all (nothing is waited for), null while the tile's are not there yet (the tile does not count as loaded),
 * else what they hold (`NO_HINTS` for a place without).
 */
export interface LoadedTile { x: number; y: number; data: TileData; hints?: HintTile | null }

/** the bridges of a set of tiles, grouped (the part of a scan that does not depend on the view, so it is kept while the tiles stay the same) */
export interface TileGroups { grouped: Grouped; loaded: ReadonlySet<string> }
export function groupTiles(tiles: readonly LoadedTile[]): TileGroups {
  const bridges = tiles.flatMap((t) => t.data.bridges);
  const atGround = tiles.flatMap((t) => t.data.ground);
  const under = bridges.length ? { lines: [...groundLines(atGround), ...waterwayLines(tiles.flatMap((t) => t.data.waterway))], water: waterAreas(tiles.flatMap((t) => t.data.water)), areas: tiles.flatMap((t) => t.data.areas ?? []) } : {};
  const hints = tiles.flatMap((t) => (t.hints ? [t.hints] : []));
  return { grouped: groupBridges(bridges, groundEnds(atGround), under, hints), loaded: new Set(tiles.filter((t) => t.hints !== null).map((t) => tileKey(t.x, t.y))) };
}

/** What a scan publishes: the bridges, the tiles still wanted for groups that are not whole, and the places of the decks (`footprint.ts`). */
export interface BridgeScan {
  shown: BridgeSample[]; more: [number, number][]; footprint: MultiPolygon | null;
  /** the same by group */
  byGroup: Record<string, MultiPolygon>;
  /** the corridors of the published tunnels by id, and whether every tunnel of the box is among them (none left out for its tiles, its length, a missing portal or its kind) */
  tunnels: Record<string, MultiPolygon>;
  tunnelsWhole: boolean;
}

/**
 * The bridges of a set of tiles: the groups (`selectBridges`) of which one piece is near the box, as far as all the tiles each stands on are among
 * them. For the groups for which they are not, the tiles that are lacking are asked for (`more`): the caller loads them and asks again.
 */
export function scanGroups({ grouped, loaded }: TileGroups, box: Box): BridgeScan {
  const r = selectBridges(grouped, box, loaded);
  const shown = r.shown.filter((b) => !b.tunnel || tunnelLength(b) >= MIN_TUNNEL_M);
  const inBox = (c: readonly number[]) => c[0]! >= box[0] && c[0]! <= box[2] && c[1]! >= box[1] && c[1]! <= box[3];
  // a tunnel of the box that is left out for its length, or one that is not modelled at all, leaves its flat copy where it is: layers are not muted whole then
  const leftOut = r.shown.length !== shown.length || grouped.skipped.some((l) => l.some(inBox));
  return { shown, more: r.more, footprint: footprintOf(shown, [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]), byGroup: footprintsByGroup(shown), tunnels: footprintsOfTunnels(shown), tunnelsWhole: r.more.length === 0 && !leftOut };
}

/** `scanGroups` of tiles at once */
export function bridgesOfTiles(tiles: readonly LoadedTile[], box: Box): BridgeScan {
  return scanGroups(groupTiles(tiles), box);
}

/** length of a line in metres */
function tunnelLength(b: BridgeSample): number {
  const kx = 111_320 * Math.cos((b.line[0]![1] * Math.PI) / 180);
  let l = 0;
  for (let i = 1; i < b.line.length; i++) l += Math.hypot((b.line[i]![0] - b.line[i - 1]![0]) * kx, (b.line[i]![1] - b.line[i - 1]![1]) * 111_320);
  return l;
}
