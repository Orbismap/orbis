// Bridges and tunnels for Orbis Pro's 3D stage. The layer `bruecken` starts this while it is on: the bridges and tunnels of the loaded
// OpenFreeMap tiles (`transportation`, `brunnel=bridge|tunnel`) are joined across tile borders and published as `BridgeSample`s;
// `pro/bruecken/` stands a deck on each bridge (surface and centre line on it) and a portal at each end of a tunnel that comes up to the ground.
import type { Map as MlMap } from 'maplibre-gl';
import { bridgesChannel } from '../../ext/channels';
import type { BridgeSample } from '../../ext/types';
import { boxInside, reachBox, type Box } from '../../map/view-reach';
import { roadClass, roadSpec, PATH_CLASSES } from '../../render/roadnet';
import { endKey, joinPieces, type LngLat } from './chains';

const SOURCE = 'ofm';
/** bridges and tunnels are modelled from here on (the street-scale rendering starts about here too) */
export const BRIDGE_MIN_ZOOM = 14.5;
const SCAN_DELAY_MS = 250;
const MAX_WAIT_MS = 1500;
const MARGIN = 0.25;
const MAX_BRIDGES = 600;
const RAIL_WIDTH_M = 4.6;
/** a tunnel shorter than this has no portal worth building (an underpass under a platform) */
const MIN_TUNNEL_M = 25;

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

type Kind = BridgeSample['kind'];
interface Group { kind: Kind; layer: number; widthM: number; mid: BridgeSample['mid']; tunnel: boolean; pieces: LngLat[][] }
type Feature = { properties?: Record<string, unknown> | null; geometry: { type: string; coordinates: unknown } };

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

/** The ends of the features at ground level (key per end): a tunnel has a portal where one of them meets its end. */
export function groundEnds(features: readonly Feature[]): Set<string> {
  const ends = new Set<string>();
  for (const f of features) for (const part of partsOf(f)) if (part.length >= 2) { ends.add(endKey(part[0]!)); ends.add(endKey(part[part.length - 1]!)); }
  return ends;
}

/** Samples from tile features: pieces grouped by what they are, joined, those near the box kept. `ground` are the ends of the roads and tracks at ground level (portals). */
export function bridgeSamples(features: readonly Feature[], box: Box, ground: ReadonlySet<string> = new Set()): BridgeSample[] {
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
  const out: BridgeSample[] = [];
  for (const g of groups.values()) {
    for (const line of joinPieces(g.pieces)) {
      if (!line.some((c) => c[0] >= box[0] && c[0] <= box[2] && c[1] >= box[1] && c[1] <= box[3])) continue;
      const a = line[0]!, z = line[line.length - 1]!;
      const portals: [boolean, boolean] = g.tunnel ? [ground.has(endKey(a)), ground.has(endKey(z))] : [false, false];
      // a tunnel nobody sees come out of the ground has nothing to draw
      if (g.tunnel && !portals[0] && !portals[1]) continue;
      out.push({
        id: `${g.tunnel ? 't' : 'b'}${g.kind}${g.layer}:${Math.round(a[0] * 1e5)},${Math.round(a[1] * 1e5)}:${line.length}`,
        line, kind: g.kind, widthM: g.widthM, layer: g.layer, mid: g.mid, tunnel: g.tunnel, portals, grounded: [false, false], joins: [[], []],
      });
    }
  }
  linkBridges(out, ground);
  return out.slice(0, MAX_BRIDGES);
}

/**
 * Sets `grounded` and `joins` of the bridges: whether an end meets a road or track at ground level, and which other bridges meet it. A long bridge is
 * mapped in several ways (spans, approaches) that the deck runs on through; only its ends at the ground rest on the ground.
 */
export function linkBridges(samples: BridgeSample[], ground: ReadonlySet<string>): void {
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

/** Publishes the bridges and tunnels of the view on the channel while it runs (the layer `bruecken` starts it); returns the function that stops it. */
export function startBridgeSource(ml: MlMap): () => void {
  let dead = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let published = false;
  let waitingSince = 0;
  let lastSig = '';
  let covered: Box | undefined;

  const clear = () => {
    if (published) { published = false; lastSig = ''; covered = undefined; bridgesChannel.reset(); }
  };
  const scan = () => {
    timer = undefined;
    if (dead) return;
    if (ml.getZoom() < BRIDGE_MIN_ZOOM || !ml.getSource(SOURCE)) { clear(); return; }
    const now = performance.now();
    if (!ml.isSourceLoaded(SOURCE)) {
      waitingSince ||= now;
      if (now - waitingSince < MAX_WAIT_MS) { schedule(); return; }
    }
    waitingSince = 0;
    const view = reachBox(ml);
    const padW = (view[2] - view[0]) * MARGIN, padH = (view[3] - view[1]) * MARGIN;
    const box: Box = [view[0] - padW, view[1] - padH, view[2] + padW, view[3] + padH];
    const features = ml.querySourceFeatures(SOURCE, { sourceLayer: 'transportation', filter: ['in', ['get', 'brunnel'], ['literal', ['bridge', 'tunnel']]] }) as unknown as Feature[];
    const ground = features.length
      ? groundEnds(ml.querySourceFeatures(SOURCE, { sourceLayer: 'transportation', filter: ['all', ['!=', ['get', 'brunnel'], 'bridge'], ['!=', ['get', 'brunnel'], 'tunnel']] }) as unknown as Feature[])
      : new Set<string>();
    const shown = bridgeSamples(features, box, ground).filter((b) => !b.tunnel || tunnelLength(b) >= MIN_TUNNEL_M);
    let sum = 0;
    for (const b of shown) sum = (sum + hash(b.id)) >>> 0;
    const sig = `${shown.length}:${sum}`;
    if (published && sig === lastSig) return;
    lastSig = sig;
    covered = box;
    published = true;
    bridgesChannel.publish(() => shown);
  };
  const schedule = () => { if (timer === undefined) timer = setTimeout(scan, SCAN_DELAY_MS); };
  const onMoveEnd = () => { if (!covered || !boxInside(covered, reachBox(ml))) schedule(); };
  const onSource = (e: { sourceId?: string }) => { if (e.sourceId === SOURCE) schedule(); };
  ml.on('sourcedata', onSource as never);
  ml.on('moveend', onMoveEnd);
  schedule();
  return () => {
    dead = true;
    clearTimeout(timer);
    ml.off('sourcedata', onSource as never);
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
