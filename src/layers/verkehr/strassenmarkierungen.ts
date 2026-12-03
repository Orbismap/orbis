// Streets at street scale: roads in their real width with their markings, the bridges and tunnels, and the steps, as ONE layer.
//   Everywhere (flat): from zoom 15 this layer paints REAL-SIZE roads (metres, scaled with the zoom) from the OpenFreeMap vector tiles:
//   smoothed asphalt, dashed centre lines that stop at junctions, oneway arrows, zebra crossings derived from footways that cross a street.
//   With Orbis Pro (3D): the same street network goes to the 3D stage (`roadsChannel`), which stands it on its own ground as one system with
//   the bridges (`features/bruecken3d/source.ts`, started here), the ramps up to them and the steps; while it does, the flat roads step aside
//   (the tunnels stay, dim, below ground).
// Everything comes from the tiles (no extra requests): the tile rendering assumes the usual layout of each road class. Mapped
// details from OpenStreetMap (stop lines, turn arrows, mapped crossings, lane counts) are not drawn for now.
import { computed, effect } from '@preact/signals';
import type { ExpressionSpecification, GeoJSONSource, LayerSpecification } from 'maplibre-gl';
import { runParser } from '../../data/worker/pool';
import { bridgeFootprints, bridgesChannel, roadsChannel } from '../../ext/channels';
import { proEnabled } from '../../ext/licence';
import { proAvailable } from '../../ext/loader';
import type { RoadNetSample } from '../../ext/types';
import { stepHintsOf } from '../../features/bruecken3d/hint-attach';
import type { HintTile } from '../../features/bruecken3d/hints';
import { StepHintSource } from '../../features/bruecken3d/step-hints';
import { startBridgeSource } from '../../features/bruecken3d/start';
import { DEM_SOURCE } from '../../render/gl/latest';
import { claimTerrain } from '../../state/view';
import { outsideDecks } from '../../map/flat-bridges';
import { boxInside, reachBox, type Box } from '../../map/view-reach';
import { addArrowIcons, arrowId } from '../../render/roadicons';
import { KERB_BRIDGE, KERB_GROUND, roadClass, type MarkFC, type RawRoad, type RoadFC } from '../../render/roadnet';
import { ROAD_COLOURS } from '../../render/roadcolours';
import { defineLayer } from '../define';

type Expr = ExpressionSpecification;
type Num = number | Expr;
const EMPTY = { type: 'FeatureCollection', features: [] } as const;
const WHITE = ROAD_COLOURS.dark.mark;
const ASPHALT = ROAD_COLOURS.dark.asphalt;
const KERB = KERB_GROUND;
const BRIDGE_KERB = KERB_BRIDGE;
const TUNNEL = '#1b1e27';
const FOOT = ROAD_COLOURS.dark.foot;
const CYCLE = ROAD_COLOURS.dark.cycle;
const STEPS = '#5d6a88';
const ZEBRA = '#8d95a6';
const TUNNEL_KERB = '#2a3142';
const RAD = Math.PI / 180;

/** Screen pixels per metre at zoom 16 for a latitude (Web Mercator, 512 px tiles). */
export const pxPerMetre16 = (lat: number) => 0.8373 / Math.cos(Math.min(85, Math.abs(lat)) * RAD);

/**
 * A length in metres as a line width/offset: proportional to 2^zoom, so it stays glued to the road. Constants may get a
 * minimum in pixels (thin markings stay visible when the true width would be below a pixel).
 */
export const metres = (v: Num, k: number, minPx = -Infinity): Expr => {
  if (typeof v === 'number') {
    const f = (z: number) => Math.max(minPx, v * k * 2 ** (z - 16));
    return ['interpolate', ['exponential', 2], ['zoom'], 16, f(16), 18, f(18), 22, v * k * 64] as unknown as Expr;
  }
  return ['interpolate', ['exponential', 2], ['zoom'], 16, ['*', v, k], 22, ['*', v, k * 64]] as unknown as Expr;
};

const all = (...f: Expr[]): Expr => ['all', ...f] as unknown as Expr;
const MID_W = 0.18;
/** dash length / gap in metres per centre-line pattern of roadnet.ts */
const MID: Record<string, [number, number]> = { a: [3, 6], b: [4, 8], c: [6, 12], d: [2, 6] };

/** Level of a tile road: the OSM layer (-1..2), at least 1 on a bridge, below ground in a tunnel. */
export const levelOf = (p: { brunnel?: string; layer?: number | string }): number => {
  const lay = Math.max(-1, Math.min(2, Math.round(Number(p.layer)) || 0));
  if (p.brunnel === 'tunnel') return -1;
  return p.brunnel === 'bridge' ? Math.max(1, lay) : lay;
};

/** Tells two sets of tile roads apart, whatever order the tiles came in: their number and a sum over class, level, ends and length. */
export function roadSignature(roads: readonly RawRoad[]): string {
  let sum = 0;
  for (const r of roads) {
    const a = r.coords[0]!, b = r.coords[r.coords.length - 1]!;
    const key = `${r.cls}|${r.level}|${r.bridge ? 1 : 0}|${r.oneway}|${r.coords.length}|${a[0]},${a[1]}|${b[0]},${b[1]}`;
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
    sum = (sum + (h >>> 0)) >>> 0;
  }
  return `${roads.length}:${sum}`;
}

type Pt = [number, number];
type NetOut = { roads: RoadFC; marks: MarkFC; arrows: { features: { geometry: { coordinates: number[] }; properties: { rot: number; lv: number; br: number } }[] }; zebras: { features: { geometry: { coordinates: number[][][][] }; properties: { lv: number; br: number } }[] } };

/**
 * The street network as the 3D stage takes it: what of it lies in `box` (a line that touches it is taken whole), below ground left out (a tunnel
 * shows nothing but its portals). `hints` are the hint tiles around it (`features/bruecken3d/hints.ts`): the steps they list get their tread count,
 * incline and handrail.
 */
export function roadNetSample(net: NetOut, box: Box, id: string, hints: readonly HintTile[] = []): RoadNetSample {
  const inBox = (c: readonly number[]) => c[0]! >= box[0] && c[0]! <= box[2] && c[1]! >= box[1] && c[1]! <= box[3];
  const pt = (c: readonly number[]): Pt => [c[0]!, c[1]!];
  return {
    id,
    roads: net.roads.features.filter((f) => f.properties.lv >= 0 && f.geometry.coordinates.some(inBox)).map((f) => {
      const line = f.geometry.coordinates.map(pt);
      const road: RoadNetSample['roads'][number] = { line, cls: f.properties.cls, width: f.properties.w, mid: f.properties.mid, level: f.properties.lv, path: f.properties.pth === 1, bridge: f.properties.br === 1 };
      const step = f.properties.cls === 'steps' && !road.bridge && hints.length ? stepHintsOf(line, road.level, hints) : undefined;
      return step ? { ...road, hints: step } : road;
    }),
    marks: net.marks.features.filter((f) => f.properties.lv >= 0 && f.properties.mid && f.geometry.coordinates.some(inBox)).map((f) => ({
      line: f.geometry.coordinates.map(pt), mid: f.properties.mid as 'a' | 'b' | 'c' | 'd', level: f.properties.lv, bridge: f.properties.br === 1,
    })),
    arrows: net.arrows.features.filter((f) => f.properties.lv >= 0 && inBox(f.geometry.coordinates)).map((f) => ({ at: pt(f.geometry.coordinates), rot: f.properties.rot, level: f.properties.lv, bridge: f.properties.br === 1 })),
    zebras: net.zebras.features.filter((f) => f.properties.lv >= 0 && f.geometry.coordinates.some((poly) => poly[0]!.some(inBox))).map((f) => ({
      stripes: f.geometry.coordinates.map((poly) => poly[0]!.slice(0, 4).map(pt)), level: f.properties.lv, bridge: f.properties.br === 1,
    })),
  };
}

export default defineLayer({
  id: 'strassenmarkierungen',
  category: 'verkehr',
  title: 'Straßen & Brücken',
  summary: 'Fahrbahnen in echter Breite mit Mittellinien, Pfeilen und Zebrastreifen ab Stadtzoom; mit Orbis Pro auf Wunsch (Beta) in 3D als ein Netz mit Brücken, Rampen, Treppen und Tunnelportalen',
  icon: 'car',
  color: '#c9ced8',
  form: 'lines',
  cadence: 'daily',
  coverage: 'Ausschnitt',
  minZoom: 15,
  // the 3D streets, bridges, steps and tunnel portals are still being built (docs/BRUECKEN-PLAN.md): off unless switched on
  options: [{ id: 'd3', label: '3D-Brücken, Treppen und Tunnel (Beta, Orbis Pro)', type: 'toggle', default: false }],
  sources: [{ name: 'OpenStreetMap-Mitwirkende, OpenFreeMap', url: 'https://www.openstreetmap.org/copyright', license: 'ODbL 1.0' }, DEM_SOURCE],
  legend: { type: 'classes', items: [
    { color: WHITE, label: 'Mittellinien (aus der Straßenklasse abgeleitet)', shape: 'line' },
    { color: WHITE, label: 'Zebrastreifen, Haltelinien, Pfeile (OpenStreetMap)', shape: 'line' },
    { color: ASPHALT, label: 'Fahrbahn in echter Breite', shape: 'line' },
    { color: '#9097a3', label: 'Brücke: Pfeiler und Brüstung (Orbis Pro)', shape: 'square' },
    { color: STEPS, label: 'Treppen (mit Orbis Pro in 3D)', shape: 'line' },
    { color: '#15151a', label: 'Tunnelportal (Orbis Pro)', shape: 'square' },
  ] },
  keywords: ['markierung', 'zebrastreifen', 'fahrbahn', 'mittellinie', 'haltelinie', 'pfeil', 'abbiegen', 'fahrstreifen', 'spur', 'sperrlinie', 'überholverbot', 'verkehrsinsel', 'road markings', 'crossing', 'lanes', 'straße', 'strasse', 'brücke', 'bruecke', 'brücken', 'tunnel', 'viadukt', 'rampe', 'treppe', 'treppen', 'stufen', '3d', 'bridge', 'bridges', 'steps', 'stairs'],

  mount(ctx) {
    const ml = ctx.map.ml;
    addArrowIcons(ml);
    const onMissing = (e: { id: string }) => { if (e.id.startsWith('rm-arrow-')) addArrowIcons(ml); };
    ml.on('styleimagemissing', onMissing);

    let k = pxPerMetre16(ml.getCenter().lat);
    const dyn: { id: string; prop: string; make(k: number): Expr }[] = [];
    const fades = new Map<string, { prop: string; z0: number; z1: number; max: number }>();
    const specs: LayerSpecification[] = [];
    /** layers that draw bridges flat on the ground: while Orbis Pro stands 3D decks on them (surface and markings on the deck) they leave out the `br` features */
    const flatBridge = new Map<string, Expr | undefined>();
    /** Registers a layer; `w`/`off` are lengths in metres that follow the zoom (and the latitude, see below). */
    const add = (id: string, spec: Record<string, unknown>, o: {
      w?: [Num, number?]; off?: Num; fade: [number, number, number]; dash?: [number, number]; filter?: Expr; bridge?: boolean;
    }) => {
      const full = `${ctx.id}.${id}`;
      const type = (spec.type as string) ?? 'line';
      const paint: Record<string, unknown> = { ...(spec.paint as object) };
      if (o.w) { const [v, floor] = o.w; paint['line-width'] = metres(v, k, floor); dyn.push({ id: full, prop: 'line-width', make: (kk) => metres(v, kk, floor) }); }
      if (o.off !== undefined) { const v = o.off; paint['line-offset'] = metres(v, k); dyn.push({ id: full, prop: 'line-offset', make: (kk) => metres(v, kk) }); }
      if (o.dash) paint['line-dasharray'] = o.dash;
      fades.set(full, { prop: type === 'fill' ? 'fill-opacity' : type === 'symbol' ? 'icon-opacity' : 'line-opacity', z0: o.fade[0], z1: o.fade[1], max: o.fade[2] });
      specs.push({ ...spec, id: full, type, paint, ...(o.filter ? { filter: o.filter } : {}) } as unknown as LayerSpecification);
      if (o.bridge) flatBridge.set(full, o.filter);
    };
    const round = { 'line-cap': 'round', 'line-join': 'round' };
    const roads = `${ctx.id}.roads`, marks = `${ctx.id}.marks`, kerbs = `${ctx.id}.kerbs`, zebras = `${ctx.id}.zebras`, arrowPts = `${ctx.id}.arrows`;
    ctx.map.addSource(arrowPts, { type: 'geojson', data: EMPTY as never });
    ctx.map.addSource(zebras, { type: 'geojson', data: EMPTY as never });
    ctx.map.addSource(kerbs, { type: 'geojson', data: EMPTY as never });
    ctx.map.addSource(roads, { type: 'geojson', data: EMPTY as never });
    ctx.map.addSource(marks, { type: 'geojson', data: EMPTY as never });
    // round ends (dead ends are round); a side road ends exactly on the centreline of the road it joins (snapNetwork), so its cap stays inside
    const sorted = { ...round, 'line-sort-key': ['get', 'rank'] };

    // Levels from the OSM `layer` tag (OpenMapTiles keeps it), drawn bottom to top: below ground (dim, no markings), ground,
    // raised 1 and 2 (bridges, bridges over bridges; own kerb, above everything below them).
    const lvIs = (lv: number): Expr => ['==', ['get', 'lv'], lv] as unknown as Expr;
    const LEVELS = [
      { lv: -1, id: 't', surf: TUNNEL, kerb: TUNNEL_KERB, kw: 0.8, a: 0.55, marks: false },
      { lv: 0, id: 'g', surf: ASPHALT, kerb: KERB, kw: 1, a: 1, marks: true },
      { lv: 1, id: 'b', surf: ASPHALT, kerb: BRIDGE_KERB, kw: 2.4, a: 1, marks: true },
      { lv: 2, id: 'c', surf: ASPHALT, kerb: BRIDGE_KERB, kw: 2.4, a: 1, marks: true },
    ];
    // a bridge kerb must stop at the bridge ends (flat caps): the asphalt on top keeps its round caps and blends into the approach road
    // bridge kerbs are one smooth outline polygon per bridge with flat ends (roadnet.ts): they widen gradually and never cut the approach road
    const notPath: Expr = ['!=', ['get', 'pth'], 1] as unknown as Expr;
    const isPath: Expr = ['==', ['get', 'pth'], 1] as unknown as Expr;
    // asphalt for roads; footways and cycle ways get their own tint
    const surfColour = (base: string): Expr => ['match', ['get', 'cls'], 'cycle', CYCLE, ['foot', 'steps', 'ped'], FOOT, base] as unknown as Expr;
    const netLevel = (L: (typeof LEVELS)[number]) => {
      const lvl = L.lv === 0 ? all(lvIs(0), notPath) : lvIs(L.lv); // ground footways are drawn below the roads; bridge and tunnel levels carry their own
      if (L.lv >= 1) add(`net.${L.id}.case`, { source: kerbs, type: 'fill', minzoom: 15, paint: { 'fill-color': ['get', 'c'], 'fill-antialias': true } }, { filter: lvIs(L.lv), fade: [15.2, 16, 1], bridge: true });
      else add(`net.${L.id}.case`, { source: roads, minzoom: 15, layout: sorted, paint: { 'line-color': L.kerb } }, { filter: lvl, w: [['+', ['get', 'w'], L.kw] as unknown as Expr], fade: [15.2, 16, 0.9 * L.a] });
      add(`net.${L.id}.surf`, { source: roads, minzoom: 15, layout: sorted, paint: { 'line-color': L.lv === 0 ? L.surf : surfColour(L.surf) } }, { filter: lvl, w: [['get', 'w'] as unknown as Expr], fade: [15.2, 16, L.a], bridge: L.lv >= 1 });
      if (!L.marks) return;
      for (const [m, [d, g]] of Object.entries(MID)) {
        add(`net.${L.id}.mid-${m}`, { source: marks, minzoom: 16.4, paint: { 'line-color': WHITE } }, { filter: all(lvIs(L.lv), ['==', ['get', 'mid'], m] as unknown as Expr), w: [MID_W, 0.7], dash: [d / MID_W, g / MID_W], fade: [16.4, 17, 0.75], bridge: L.lv >= 1 });
      }
    };
    // footways and cycle ways lie UNDER the roads (a mapped crossing then shows as the road, not as a pale bar across it)
    const pathLayer = () => {
      add('net.paths', { source: roads, minzoom: 15, layout: sorted, paint: { 'line-color': surfColour(FOOT) } }, { filter: all(isPath, lvIs(0)), w: [['get', 'w'] as unknown as Expr], fade: [15.2, 16, 0.95] });
      add('net.steps', { source: roads, minzoom: 16, layout: { 'line-cap': 'butt' }, paint: { 'line-color': STEPS } }, { filter: all(['==', ['get', 'cls'], 'steps'] as unknown as Expr, lvIs(0)), w: [['get', 'w'] as unknown as Expr], dash: [0.2, 0.2], fade: [16, 16.8, 0.9] });
    };
    netLevel(LEVELS[0]!);
    pathLayer();
    netLevel(LEVELS[1]!);
    netLevel(LEVELS[2]!);
    netLevel(LEVELS[3]!);
    // arrows are the first markings to appear (before centre lines): from 15.8 on, never smaller than a readable minimum
    const ARROW_FROM = 15.8;
    const arrowSizeOf = (metresLong: number) => (kk: number): Expr => {
      const real = (z: number) => (metresLong * kk * 2 ** (z - 16)) / 32;
      return ['interpolate', ['exponential', 2], ['zoom'], ARROW_FROM, Math.max(0.32, real(ARROW_FROM)), 18, Math.max(0.32, real(18)), 22, real(22)] as unknown as Expr;
    };
    const arrowSize = arrowSizeOf(3.2);
    add('oneway', {
      source: arrowPts, type: 'symbol', minzoom: ARROW_FROM,
      layout: {
        'icon-image': arrowId('s'), 'icon-rotate': ['get', 'rot'], 'icon-allow-overlap': true, 'icon-ignore-placement': true,
        'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map',
        'icon-size': arrowSize(k),
      },
      paint: {},
    }, { fade: [ARROW_FROM, 16.4, 0.7], bridge: true });
    dyn.push({ id: `${ctx.id}.oneway`, prop: 'icon-size', make: arrowSize });

    // zebra crossings derived from the network (a footway crossing a street): 
    add('zebra.derived', { source: zebras, type: 'fill', minzoom: 15.5, paint: { 'fill-color': ZEBRA, 'fill-antialias': true } }, { fade: [15.5, 16.2, 0.95], bridge: true });

    for (const s of specs) ctx.map.addLayer(s, 'lines');
    // Orbis Pro draws the bridges as 3D decks with their own surface and markings (`pro/bruecken/`): the flat copy leaves them out
    const stopBridges = effect(() => {
      // only where a deck stands (`bridgeFootprints`): a bridge without one keeps its flat surface and markings
      const decks = bridgesChannel.presented.value ? bridgeFootprints.value : null;
      const outside = decks ? (outsideDecks(['==', ['get', 'br'], 1], decks) as unknown as Expr) : null;
      for (const [id, own] of flatBridge) if (ml.getLayer(id)) ml.setFilter(id, (outside ? (own ? all(own, outside) : outside) : own ?? null) as never);
    });
    const ids = specs.map((s) => s.id);
    // Orbis Pro stands the whole network in 3D (`roadsChannel.presented`): the flat roads step aside, the dim tunnels below ground stay
    const aboveGround = ids.filter((id) => !id.startsWith(`${ctx.id}.net.t.`));
    const stopRoads3d = effect(() => {
      const solid = roadsChannel.presented.value;
      for (const id of aboveGround) if (ml.getLayer(id)) ml.setLayoutProperty(id, 'visibility', solid ? 'none' : 'visible');
    });
    // the bridges and tunnels for the 3D stage (Orbis Pro), from the same tiles
    let stopBridgeSource: (() => void) | undefined;
    // The 3D streets stand on the terrain: while the layer is switched on (not only running in the background of Erkunden) with Orbis Pro, it
    // holds the terrain on. Without it they are drawn over the flat map as high as they stand over the ground under them, which makes a level
    // bridge over a cutting a hump. (karten/active is loaded late: it reads the layer registry, which reads this file.)
    const want3d = computed(() => proAvailable && proEnabled.value && ctx.options.value.d3 === true);
    let releaseTerrain: (() => void) | undefined;
    let stopTerrain: (() => void) | undefined;
    let dead = false;
    void import('../../karten/active').then(({ activeIds }) => {
      if (dead) return;
      stopTerrain = effect(() => {
        const want = want3d.value && activeIds.value.includes(ctx.id);
        if (want && !releaseTerrain) releaseTerrain = claimTerrain();
        else if (!want && releaseTerrain) { releaseTerrain(); releaseTerrain = undefined; }
      });
    });
    const stopPro = effect(() => {
      stopBridgeSource?.();
      stopBridgeSource = want3d.value ? startBridgeSource(ml) : undefined;
    });

    // the zoom-to-metres factor depends on the latitude: refresh when the view moved far enough north/south to matter
    const onMove = () => {
      const kk = pxPerMetre16(ml.getCenter().lat);
      if (Math.abs(kk / k - 1) < 0.04) return;
      k = kk;
      for (const d of dyn) if (ml.getLayer(d.id)) {
        if (d.prop === 'icon-size') ml.setLayoutProperty(d.id, 'icon-size', d.make(k));
        else ml.setPaintProperty(d.id, d.prop as never, d.make(k) as never);
      }
    };
    ml.on('moveend', onMove);

    // the road network is rebuilt from the tiles that are loaded for the view (smoothed, deduplicated, markings cut at junctions).
    // Cheap by design: the heavy part runs in a worker, it only runs when the view left the area built last time or new
    // tiles brought other roads, and an answer for an outdated view is dropped. Handing the result to the map costs the
    // main thread by its size: so only the ground near the view (view-reach, not a tilted view's horizon), and tiles that
    // arrive while the camera moves inside that ground wait until it rests.
    const NET_ZOOM = 15.2;
    type DerivedZebra = { type: 'Feature'; geometry: unknown; properties: { lv: number; mid: number[] } };
    let derived: DerivedZebra[] = [];
    const showDerived = () => (ml.getSource(zebras) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: derived } as never);
    let hadNet = false;
    let dirty = true;
    let seq = 0;
    let built: Box | undefined;
    /** what the last build was made of: the same roads again need no new one */
    let madeOf = '';
    let netTimer: ReturnType<typeof setTimeout> | undefined;
    // The network for the 3D stage: the part of the last build around the view (the stage builds every line of it, so not the whole
    // margin the flat roads keep), sent again when the view leaves it
    let lastNet: NetOut | undefined;
    let sent: Box | undefined;
    let sentSeq = 0;
    const SEND_MARGIN = 0.3;
    // the hint tiles for the steps (nothing is asked of the network where the hint file does not exist)
    const stepHints = new StepHintSource();
    const send = () => {
      if (!roadsChannel.listening) return;
      if (!lastNet || !want3d.peek()) { if (sent) { sent = undefined; sentSeq++; roadsChannel.publish(() => []); } return; }
      const view = reachBox(ml);
      if (sent && boxInside(sent, view)) return;
      const mx = (view[2] - view[0]) * SEND_MARGIN, my = (view[3] - view[1]) * SEND_MARGIN;
      const box: Box = [view[0] - mx, view[1] - my, view[2] + mx, view[3] + my];
      const net = lastNet;
      const mine = ++sentSeq;
      const id = `net${mine}`;
      sent = box;
      // the network goes out when the hint tiles of its steps are there: not before, so that the steps do not change when they come
      void stepHints.around(box).catch(() => [] as HintTile[]).then((hints) => {
        if (dead || mine !== sentSeq) return;
        roadsChannel.publish(() => [roadNetSample(net, box, id, hints)]);
      });
    };
    const resend = () => { sent = undefined; send(); };
    const rebuild = async () => {
      const rs = ml.getSource(roads) as GeoJSONSource | undefined, ms = ml.getSource(marks) as GeoJSONSource | undefined;
      if (!rs || !ms) return;
      if (ml.getZoom() < NET_ZOOM) {
        seq++; built = undefined; dirty = true; madeOf = '';
        if (hadNet) { rs.setData(EMPTY as never); ms.setData(EMPTY as never); (ml.getSource(kerbs) as GeoJSONSource | undefined)?.setData(EMPTY as never); (ml.getSource(arrowPts) as GeoJSONSource | undefined)?.setData(EMPTY as never); derived = []; showDerived(); hadNet = false; }
        lastNet = undefined;
        send();
        return;
      }
      const view = reachBox(ml);
      const inside = built && boxInside(built, view);
      if (inside && (!dirty || ml.isMoving())) { send(); return; } // `moveend` asks again
      dirty = false;
      const padX = (view[2] - view[0]) * 0.5, padY = (view[3] - view[1]) * 0.5;
      const area: Box = [view[0] - padX, view[1] - padY, view[2] + padX, view[3] + padY];
      const inView = (c: number[]) => c[0]! > area[0] && c[0]! < area[2] && c[1]! > area[1] && c[1]! < area[3];
      const raw: RawRoad[] = [];
      for (const f of ml.querySourceFeatures('ofm', { sourceLayer: 'transportation' })) {
        const p = f.properties as { class?: string; subclass?: string; ramp?: number; oneway?: number; brunnel?: string; layer?: number | string };
        const cls = roadClass(p);
        if (!cls) continue;
        const g = f.geometry;
        const parts = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
        for (const coords of parts) if (coords.some(inView)) raw.push({ cls, oneway: Number(p.oneway) || 0, level: levelOf(p), coords, bridge: p.brunnel === 'bridge' });
      }
      const signature = roadSignature(raw);
      if (signature === madeOf) { seq++; built = area; send(); return; } // an answer still on its way is for other roads: dropped
      const c = ml.getCenter();
      const mine = ++seq;
      try {
        const net = await runParser('roadNet', { roads: raw, lon0: c.lng, lat0: c.lat }, { signal: ctx.signal });
        if (mine !== seq) return;
        rs.setData(net.roads as never);
        ms.setData(net.marks as never);
        (ml.getSource(kerbs) as GeoJSONSource | undefined)?.setData(net.kerbs as never);
        (ml.getSource(arrowPts) as GeoJSONSource | undefined)?.setData(net.arrows as never);
        derived = net.zebras.features as DerivedZebra[];
        showDerived();
        built = area;
        madeOf = signature;
        hadNet = true;
        lastNet = net as unknown as NetOut;
        resend();
      } catch { dirty = true; }
    };
    const schedule = () => { clearTimeout(netTimer); netTimer = setTimeout(() => void rebuild(), 300); };
    const onSource = (e: { sourceId?: string; tile?: unknown }) => { if (e.sourceId === 'ofm' && e.tile) { dirty = true; schedule(); } };
    ml.on('moveend', schedule);
    ml.on('sourcedata', onSource);
    // the stage starts listening after the layer (Pro loads late): it gets what there is at once
    const stopListener = roadsChannel.onListener(resend);
    // the 3D switch: the stage gets the network, or an empty one (the flat roads come back)
    const stopD3 = effect(() => { want3d.value; resend(); });
    schedule();

    ctx.status({ state: 'ready', note: 'Fahrbahnen und Markierungen aus den Kartenkacheln (ohne OpenStreetMap-Detailabfrage)' });
    const stopOpacity = effect(() => {
      const o = ctx.opacity.value;
      for (const [id, f] of fades) {
        if (!ml.getLayer(id)) continue;
        const v = ['interpolate', ['linear'], ['zoom'], f.z0, 0, f.z1, Math.max(0.03, f.max * o)];
        if (f.prop === 'icon-opacity') ml.setPaintProperty(id, 'icon-opacity', v as never);
        else ml.setPaintProperty(id, f.prop as never, v as never);
      }
    });
    return { destroy: () => { dead = true; stopTerrain?.(); releaseTerrain?.(); stopOpacity(); stopBridges(); stopRoads3d(); stopPro(); stopBridgeSource?.(); stopListener(); stopD3(); roadsChannel.reset(); ml.off('moveend', onMove); ml.off('moveend', schedule); ml.off('sourcedata', onSource); clearTimeout(netTimer); ml.off('styleimagemissing', onMissing); ctx.map.remove({ layers: [...ids].reverse(), sources: [roads, marks, kerbs, zebras, arrowPts] }); } };
  },
});
