// Bridges and tunnels for Orbis Pro's 3D stage. The layer `bruecken` starts this while it is on: the bridges and tunnels of the loaded
// OpenFreeMap tiles (`transportation`, `brunnel=bridge|tunnel`) are joined across tile borders and published as `BridgeSample`s;
// `pro/bruecken/` stands a deck on each bridge (surface and centre line on it) and a portal at each end of a tunnel that comes up to the ground.
import type { Map as MlMap } from 'maplibre-gl';
import { bridgesChannel } from '../../ext/channels';
import type { BridgeSample } from '../../ext/types';
import { boxInside, reachBox, type Box } from '../../map/view-reach';
import { roadClass, roadSpec, PATH_CLASSES } from '../../render/roadnet';
import { endKey, joinPieces, type LngLat } from './chains';
import { cachedTile, loadTile, tileBeyond, tileKey, tilesCovering, type Feature, type TileData } from './tiles';
import { approachAt, bridgeNeeds, CLEARANCE, frameAt, LineIndex, waterIndex, type UnderLine, type WaterArea } from './under';

const SOURCE = 'ofm';
/** bridges and tunnels are modelled from here on (the street-scale rendering starts about here too) */
export const BRIDGE_MIN_ZOOM = 14.5;
const SCAN_DELAY_MS = 250;
const MARGIN = 0.25;
const MAX_BRIDGES = 600;
const RAIL_WIDTH_M = 4.6;
/** a tunnel shorter than this has no portal worth building (an underpass under a platform) */
const MIN_TUNNEL_M = 25;

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

type Kind = BridgeSample['kind'];
interface Group { kind: Kind; layer: number; widthM: number; mid: BridgeSample['mid']; tunnel: boolean; pieces: LngLat[][] }

/** The kind, deck width and centre line pattern of a `transportation` feature, or null for what is not modelled (ferries, aerialways, subway tunnels, footway tunnels …). */
export function bridgeLook(p: Record<string, unknown>, tunnel = false): { kind: Kind; widthM: number; mid: BridgeSample['mid'] } | null {
  // a subway runs under the city for kilometres: its mouths are few and not what the layer is about
  if (p.class === 'transit') return tunnel ? null : { kind: 'rail', widthM: RAIL_WIDTH_M, mid: '' };
  if (p.class === 'rail') return { kind: 'rail', widthM: RAIL_WIDTH_M, mid: '' };
  const cls = roadClass(p);
  if (!cls) return null;
  const oneway = Number(p.oneway) || 0;
  const spec = roadSpec(cls, oneway);
  if (PATH_CLASSES.includes(cls)) return tunnel ? null : { kind: 'path', widthM: Math.max(2.8, spec.w + 0.8), mid: '' };
  return { kind: 'road', widthM: spec.w + 1.4, mid: spec.mid };
}

const partsOf = (f: Feature): LngLat[][] =>
  (f.geometry.type === 'LineString' ? [f.geometry.coordinates as number[][]] : f.geometry.type === 'MultiLineString' ? (f.geometry.coordinates as number[][][]) : [])
    .map((part) => part.map((c) => [c[0]!, c[1]!] as LngLat));

/** The lines at ground level by their ends (key per end, each line as it is): a tunnel has a portal where one of them meets its end, a bridge rests on the ground there and its ramp runs along it. */
export function groundEnds(features: readonly Feature[]): Map<string, LngLat[][]> {
  const ends = new Map<string, LngLat[][]>();
  const add = (k: string, part: LngLat[]) => (ends.get(k) ?? ends.set(k, []).get(k)!).push(part);
  for (const f of features) for (const part of partsOf(f)) if (part.length >= 2) { add(endKey(part[0]!), part); add(endKey(part[part.length - 1]!), part); }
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

/**
 * Samples from tile features: pieces grouped by what they are, joined, linked to the pieces they meet. `ground` are the lines at ground level by
 * their ends (portals, the ground ends of bridges, the ramps). A bridge is kept when it, or a bridge it hangs together with, is near the box: a long
 * bridge whose middle is in view is built from end to end, as far as the tiles reach.
 */
export function bridgeSamples(features: readonly Feature[], box: Box, ground: ReadonlyMap<string, readonly LngLat[][]> = new Map(), under: Under = {}): BridgeSample[] {
  const groups = new Map<string, Group>();
  for (const f of features) {
    const p = f.properties ?? {};
    const tunnel = p.brunnel === 'tunnel';
    const look = bridgeLook(p, tunnel);
    if (!look) continue;
    const layer = tunnel ? Math.min(-1, Math.round(Number(p.layer)) || -1) : Math.max(1, Math.round(Number(p.layer)) || 1);
    const k = `${look.kind}|${layer}|${look.widthM}|${look.mid}|${tunnel}`;
    const g = groups.get(k) ?? { ...look, layer, tunnel, pieces: [] };
    groups.set(k, g);
    g.pieces.push(...partsOf(f));
  }
  const all: BridgeSample[] = [];
  for (const g of groups.values()) {
    for (const line of joinPieces(g.pieces)) {
      const a = line[0]!, z = line[line.length - 1]!;
      const portals: [boolean, boolean] = g.tunnel ? [ground.has(endKey(a)), ground.has(endKey(z))] : [false, false];
      // a tunnel nobody sees come out of the ground has nothing to draw
      if (g.tunnel && !portals[0] && !portals[1]) continue;
      all.push({
        // both ends: two ways that fork from one node and have as many points are two bridges
        id: `${g.tunnel ? 't' : 'b'}${g.kind}${g.layer}:${Math.round(a[0] * 1e5)},${Math.round(a[1] * 1e5)}:${Math.round(z[0] * 1e5)},${Math.round(z[1] * 1e5)}:${line.length}`,
        line, kind: g.kind, widthM: g.widthM, layer: g.layer, mid: g.mid, tunnel: g.tunnel, portals, grounded: [false, false], joins: [[], []], needs: [], approach: [null, null], area: null,
      });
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
  const near = (b: BridgeSample) => b.line.some((c) => c[0] >= box[0] && c[0] <= box[2] && c[1] >= box[1] && c[1] <= box[3]);
  // the bridges that hang together with one near the box
  const byId = new Map(all.map((b) => [b.id, b]));
  const keep = new Set<string>();
  const stack = all.filter(near).map((b) => b.id);
  while (stack.length) {
    const id = stack.pop()!;
    if (keep.has(id)) continue;
    keep.add(id);
    for (const j of byId.get(id)!.joins.flat()) if (!keep.has(j.id)) stack.push(j.id);
  }
  const out = all.filter((b) => keep.has(b.id)).slice(0, MAX_BRIDGES);
  const bridges = out.filter((b) => !b.tunnel);
  if (bridges.length) {
    const { kx, ky } = frameAt(bridges[0]!.line[0]![1]);
    const lines = under.lines?.length ? new LineIndex(under.lines, kx, ky) : null;
    const water = under.water?.length ? waterIndex(under.water) : null;
    const needs = bridgeNeeds(bridges, lines, water, kx, ky);
    // the ends of the bridges: a ramp that reaches one stops there (the stretch between two bridges is a link)
    const stops = new Set(bridges.flatMap((b) => [endKey(b.line[0]!), endKey(b.line[b.line.length - 1]!)]));
    for (const b of bridges) {
      b.area = areaOf(b.line, under.areas ?? []);
      b.needs = needs.get(b.id) ?? [];
      b.approach = [b.grounded[0] ? approachAt(b.line, 0, ground, kx, ky, stops) : null, b.grounded[1] ? approachAt(b.line, 1, ground, kx, ky, stops) : null];
    }
  }
  return out;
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
      s.joins[end] = ends.filter((o) => o.s !== s).map((o) => ({ id: o.s.id, end: o.end }));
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

/** how often the tiles are read again for open bridge ends (a bridge of 7 km crosses four tiles) */
const COMPLETE_ROUNDS = 5;
/** most tiles read for the ends of bridges, besides those of the view */
const MAX_EXTRA_TILES = 14;

/**
 * The bridges of a set of tiles. Where one is cut off at a tile edge and the tile beyond is not among them, that tile is asked for (`more`): the
 * caller loads it and asks again, until the bridge is whole.
 */
export function bridgesOfTiles(tiles: readonly TileData[], box: Box): { shown: BridgeSample[]; more: [number, number][] } {
  const bridges = tiles.flatMap((t) => t.bridges);
  if (!bridges.length) return { shown: [], more: [] };
  const atGround = tiles.flatMap((t) => t.ground);
  const shown = bridgeSamples(bridges, box, groundEnds(atGround), { lines: [...groundLines(atGround), ...waterwayLines(tiles.flatMap((t) => t.waterway))], water: waterAreas(tiles.flatMap((t) => t.water)), areas: tiles.flatMap((t) => t.areas ?? []) })
    .filter((b) => !b.tunnel || tunnelLength(b) >= MIN_TUNNEL_M);
  // the ends that are cut off at a tile edge (not on the ground, not met by another bridge)
  const more = new Map<string, [number, number]>();
  for (const b of shown) {
    if (b.tunnel) continue;
    for (const end of [0, 1] as const) {
      if (b.grounded[end] || b.joins[end].length) continue;
      const n = b.line.length;
      const t = end === 0 ? tileBeyond(b.line[0]!, b.line[1]!) : tileBeyond(b.line[n - 1]!, b.line[n - 2]!);
      if (t) more.set(tileKey(t[0], t[1]), t);
    }
  }
  return { shown, more: [...more.values()] };
}

/** Publishes the bridges and tunnels of the view on the channel while it runs (the layer `bruecken` starts it); returns the function that stops it. */
export function startBridgeSource(ml: MlMap): () => void {
  let dead = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let published = false;
  let lastSig = '';
  let covered: Box | undefined;
  const clear = () => {
    if (published) { published = false; lastSig = ''; covered = undefined; bridgesChannel.reset(); }
  };
  const scan = () => {
    timer = undefined;
    if (dead) return;
    if (ml.getZoom() < BRIDGE_MIN_ZOOM || !ml.getSource(SOURCE)) { clear(); return; }
    const view = reachBox(ml);
    const padW = (view[2] - view[0]) * MARGIN, padH = (view[3] - view[1]) * MARGIN;
    const box: Box = [view[0] - padW, view[1] - padH, view[2] + padW, view[3] + padH];
    const wanted = new Map(tilesCovering(box).map((t) => [tileKey(t[0], t[1]), t] as const));
    const inView = [...wanted.values()];
    /** the tiles beyond the view that bridges are cut off at (found again at every scan: the tiles are cached) */
    const extra = new Map<string, [number, number]>();
    // the tiles of the view first: nothing is published until they are there
    const missingView = inView.filter(([x, y]) => !cachedTile(x, y));
    if (missingView.length) { void Promise.all(missingView.map(([x, y]) => loadTile(x, y))).then(() => { if (!dead) schedule(); }); return; }
    let shown: BridgeSample[] = [];
    for (let round = 0; round < COMPLETE_ROUNDS; round++) {
      const have = [...wanted.values()].map(([x, y]) => cachedTile(x, y)).filter((t): t is TileData => !!t);
      const r = bridgesOfTiles(have, box);
      shown = r.shown;
      const fresh = r.more.filter(([x, y]) => !wanted.has(tileKey(x, y)) && extra.size < MAX_EXTRA_TILES);
      if (!fresh.length) break;
      for (const t of fresh) { wanted.set(tileKey(t[0], t[1]), t); extra.set(tileKey(t[0], t[1]), t); }
      // the new ones are not here yet: they are loaded, and the scan runs again when they are
      if (fresh.some(([x, y]) => !cachedTile(x, y))) break;
    }
    const lacking = [...wanted.values()].filter(([x, y]) => !cachedTile(x, y));
    if (lacking.length) void Promise.all(lacking.map(([x, y]) => loadTile(x, y))).then(() => { if (!dead) schedule(); });
    let sum = 0;
    for (const b of shown) sum = (sum + hash(`${b.id}|${b.grounded}|${b.joins.flat().length}|${b.needs.map((n) => `${Math.round(n.from)}-${Math.round(n.to)}-${Math.round(n.clr)}`).join(',')}|${b.approach.map((a) => a?.length ?? 0)}|${b.area?.length ?? 0}`)) >>> 0;
    const sig = `${shown.length}:${sum}`;
    if (published && sig === lastSig) return;
    lastSig = sig;
    covered = box;
    published = true;
    bridgesChannel.publish(() => shown);
  };
  const schedule = () => { if (timer === undefined) timer = setTimeout(scan, SCAN_DELAY_MS); };
  const onMoveEnd = () => { if (!covered || !boxInside(covered, reachBox(ml))) schedule(); };
  ml.on('moveend', onMoveEnd);
  schedule();
  return () => {
    dead = true;
    clearTimeout(timer);
    ml.off('moveend', onMoveEnd);
    bridgesChannel.reset();
  };
}

/** length of a line in metres */
function tunnelLength(b: BridgeSample): number {
  const kx = 111_320 * Math.cos((b.line[0]![1] * Math.PI) / 180);
  let l = 0;
  for (let i = 1; i < b.line.length; i++) l += Math.hypot((b.line[i]![0] - b.line[i - 1]![0]) * kx, (b.line[i]![1] - b.line[i - 1]![1]) * 111_320);
  return l;
}
