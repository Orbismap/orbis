// Streets at street scale: roads in their real width with their markings, the bridges and tunnels, and the steps, as ONE layer.
//   Everywhere (flat): from zoom 15 this layer paints REAL-SIZE roads (metres, scaled with the zoom) from the OpenFreeMap vector tiles:
//   smoothed asphalt, dashed centre lines that stop at junctions, oneway arrows, zebra crossings derived from footways that cross a street.
//   With Orbis Pro (3D): the stage builds the VOLUMES (slab, piers, ramp walls, steps; `roadsChannel` hands it the network, the bridges come from
//   `features/bruecken3d/source.ts`, started here) and ALL road surfaces as 2.5D slabs with their markings, as one network: ground, ramps, bridge decks, footways
//   (`pro/bruecken/roads.ts`), and gives back the lines of the decks with their heights (`deckLines`). Once it has built them (`roadsChannel.presented`) the flat
//   layers of level 0 step aside (`ground` below: roads, footways, centre lines, steps, and the arrows and zebras of level 0), and so do the surface, kerb and centre-line
//   twins of the decks (`deckSurfaces`; the labels on the decks and the steps are the stage's). The bridges get a TWIN of each of their flat layers (`deck-twin.ts`:
//   the same paint and layout, plus `line-elevation-profile`) on the deck lines, which draw as before where the stage has no streets, and the flat bridges step aside
//   once the twins are on screen (`bridgesCovered`).
// Everything comes from the tiles (no extra requests): the tile rendering assumes the usual layout of each road class. Mapped
// details from OpenStreetMap (stop lines, turn arrows, mapped crossings, lane counts) are not drawn for now.
import { computed, effect, signal } from '@preact/signals';
import type { ExpressionSpecification, GeoJSONSource, LayerSpecification } from 'maplibre-gl';
import { runParser } from '../../data/worker/pool';
import { bridgeGroupFootprints, bridgesCovered, deckLines, roadsChannel, tunnelFootprints, tunnelsCovered } from '../../ext/channels';
import { proEnabled } from '../../ext/licence';
import { proAvailable } from '../../ext/loader';
import type { RoadNetSample } from '../../ext/types';
import { stepHintsOf } from '../../features/bruecken3d/hint-attach';
import type { HintTile } from '../../features/bruecken3d/hints';
import { StepHintSource } from '../../features/bruecken3d/step-hints';
import { RoadHintSource } from '../../features/strassen/roadhints';
import { startBridgeSource } from '../../features/bruecken3d/start';
import { DEM_SOURCE } from '../../render/gl/latest';
import { claimTerrain } from '../../state/view';
import { outsideDecks, TUNNEL_TWIN_ZOOM } from '../../map/flat-bridges';
import { afterDrawn } from '../../features/bruecken3d/deck-draw';
import { coverOf, coverOfTunnels, deckFeatures, deckOnly, deckTwin, labelFeatures, labelTwin } from '../../features/bruecken3d/deck-twin';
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
/** the share of the flat tunnel's opacity its twin under the terrain has */
const TUNNEL_XRAY = 0.4;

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
const MID: Record<string, [number, number]> = { a: [3, 6], b: [4, 8], c: [6, 12], d: [2, 6], s: [0, 0] };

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
type NetOut = { roads: RoadFC; marks: MarkFC; arrows: { features: { geometry: { coordinates: number[] }; properties: { rot: number; lv: number; br: number; k?: string } }[] }; zebras: { features: { geometry: { coordinates: number[][][][] }; properties: { lv: number; br: number } }[] } };

/**
 * The street network as the 3D stage takes it: what of it lies in `box` (a line that touches it is taken whole), below ground left out (a tunnel
 * shows nothing but its portals). `hints` are the hint tiles around it (`features/bruecken3d/hints.ts`): the steps they list get their tread count,
 * incline and handrail.
 */
export function roadNetSample(net: NetOut, box: Box, id: string, hints: readonly HintTile[] = [], debug = false): RoadNetSample {
  const inBox = (c: readonly number[]) => c[0]! >= box[0] && c[0]! <= box[2] && c[1]! >= box[1] && c[1]! <= box[3];
  const pt = (c: readonly number[]): Pt => [c[0]!, c[1]!];
  return {
    id,
    ...(debug ? { debug } : {}),
    roads: net.roads.features.filter((f) => f.properties.lv >= 0 && f.geometry.coordinates.some(inBox)).map((f) => {
      const line = f.geometry.coordinates.map(pt);
      const road: RoadNetSample['roads'][number] = { line, cls: f.properties.cls, width: f.properties.w, mid: f.properties.mid, level: f.properties.lv, path: f.properties.pth === 1, bridge: f.properties.br === 1 };
      const step = f.properties.cls === 'steps' && !road.bridge && hints.length ? stepHintsOf(line, road.level, hints) : undefined;
      return step ? { ...road, hints: step } : road;
    }),
    marks: net.marks.features.filter((f) => f.properties.lv >= 0 && f.properties.mid && f.geometry.coordinates.some(inBox)).map((f) => ({
      line: f.geometry.coordinates.map(pt), mid: f.properties.mid as 'a' | 'b' | 'c' | 'd' | 's', level: f.properties.lv, bridge: f.properties.br === 1,
    })),
    arrows: net.arrows.features.filter((f) => f.properties.lv >= 0 && inBox(f.geometry.coordinates)).map((f) => ({ at: pt(f.geometry.coordinates), rot: f.properties.rot, level: f.properties.lv, bridge: f.properties.br === 1, ...(f.properties.k ? { kind: f.properties.k } : {}) })),
    zebras: net.zebras.features.filter((f) => f.properties.lv >= 0 && f.geometry.coordinates.some((poly) => poly[0]!.some(inBox))).map((f) => ({
      stripes: f.geometry.coordinates.map((poly) => poly[0]!.slice(0, 4).map(pt)), level: f.properties.lv, bridge: f.properties.br === 1,
    })),
  };
}

export default defineLayer({
  id: 'strassenmarkierungen',
  category: 'verkehr',
  title: 'Straßen & Brücken',
  summary: 'Fahrbahnen in echter Breite mit Mittellinien, Pfeilen und Zebrastreifen ab Stadtzoom; mit Orbis Pro in 3D als ein Netz mit Brücken, Rampen, Treppen und Tunnelportalen',
  icon: 'car',
  color: '#c9ced8',
  form: 'lines',
  cadence: 'daily',
  coverage: 'Ausschnitt',
  minZoom: 15,
  // for the development of the 3D streets, not part of the app as shipped
  ...(import.meta.env.DEV ? { options: [{ id: 'debug', label: 'Debug-Ansicht (3D-Straßen)', type: 'toggle' as const, default: false }] } : {}),
  sources: [{ name: 'OpenStreetMap-Mitwirkende, OpenFreeMap', url: 'https://www.openstreetmap.org/copyright', license: 'ODbL 1.0' }, DEM_SOURCE],
  legend: { type: 'classes', items: [
    { color: WHITE, label: 'Mittellinien (aus Spurzahl oder Straßenklasse)', shape: 'line' },
    { color: WHITE, label: 'Zebrastreifen, Haltelinien, Pfeile (OpenStreetMap)', shape: 'line' },
    { color: ASPHALT, label: 'Fahrbahn in echter Breite', shape: 'line' },
    { color: '#9097a3', label: 'Brücke: Pfeiler (Orbis Pro)', shape: 'square' },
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
    /** layers that draw bridges flat on the ground: where Orbis Pro has the lines of the decks on the map (`bridgesCovered`) they leave out the `br` features there */
    const flatBridge = new Map<string, Expr | undefined>();
    /** flat tunnel layers (level -1): they step aside from zoom 15 where Pro has the tunnel lines on screen (`tunnelsCovered`) */
    const flatTunnel = new Map<string, Expr | undefined>();
    /** the flat layers the stage's streets replace: those of level 0 (hidden), and the mixed ones (their level 0 features are left out) */
    const ground = new Set<string>(), mixed = new Set<string>();
    /** the twins of those layers, for the lines of the decks (only while Pro's 3D bridges are on, see `stopDeck`) */
    const twins: LayerSpecification[] = [];
    /** the twins that draw the SURFACE of the decks (kerb, road, footway, centre lines): they step aside while the stage draws the streets, over ground, ramps and decks alike (`stopSurfaces`) */
    const deckSurfaces = new Set<string>();
    const deckRoads = `${ctx.id}.deck-roads`, deckMarks = `${ctx.id}.deck-marks`, deckLabels = `${ctx.id}.deck-labels`;
    /** Registers a layer; `w`/`off` are lengths in metres that follow the zoom (and the latitude, see below). */
    const add = (id: string, spec: Record<string, unknown>, o: {
      w?: [Num, number?]; off?: Num; fade: [number, number, number]; dash?: [number, number]; filter?: Expr; bridge?: boolean;
      /** a layer of the deck lines only (no flat layer): `source` is one of the twin sources */
      deckOnly?: boolean;
      /** a flat tunnel layer: it gets a twin whose road runs under the terrain, and steps aside from zoom 15 once that is drawn */
      tunnel?: boolean;
      /** a layer of level 0 only: it is hidden while the stage has built the streets at ground level (`ground`) */
      ground?: boolean;
      /** a layer of ground and bridge features (arrows, zebras): while the stage has built the streets it leaves out those of level 0 (`mixed`) */
      mixed?: boolean;
    }) => {
      const full = `${ctx.id}.${id}`;
      const type = (spec.type as string) ?? 'line';
      const paint: Record<string, unknown> = { ...(spec.paint as object) };
      if (o.w) { const [v, floor] = o.w; paint['line-width'] = metres(v, k, floor); dyn.push({ id: full, prop: 'line-width', make: (kk) => metres(v, kk, floor) }); }
      if (o.off !== undefined) { const v = o.off; paint['line-offset'] = metres(v, k); dyn.push({ id: full, prop: 'line-offset', make: (kk) => metres(v, kk) }); }
      if (o.dash) paint['line-dasharray'] = o.dash;
      fades.set(full, { prop: type === 'fill' ? 'fill-opacity' : type === 'symbol' ? 'icon-opacity' : 'line-opacity', z0: o.fade[0], z1: o.fade[1], max: o.fade[2] });
      const made = { ...spec, id: full, type, paint, ...(o.filter ? { filter: o.filter } : {}) } as unknown as LayerSpecification;
      if (o.deckOnly) { twins.push(deckOnly(made)); deckSurfaces.add(full); }
      else specs.push(made);
      if (o.bridge) flatBridge.set(full, o.filter);
      if (o.ground) ground.add(full);
      if (o.mixed) mixed.add(full);
      if (o.tunnel) flatTunnel.set(full, o.filter);
      // the twin of a flat bridge line: the same layer on the deck lines, with the profile (width, opacity and latitude follow the flat layer's). A tunnel's road is drawn
      // by the fork's underground pass, never hidden by the terrain over it, dimmed by the layer's own opacity (0.55)
      const twin = (o.bridge || o.tunnel) && !o.deckOnly ? deckTwin(made, { [roads]: deckRoads, [marks]: deckMarks }, o.tunnel ? { 'line-depth-occlusion-factor': 1 } : undefined) : null;
      if (twin) {
        twins.push(twin);
        if (o.bridge) deckSurfaces.add(twin.id);
        // a tunnel's road under the hill is a subtle x-ray (the fork has no half occlusion: it is hidden by what stands on the ground or not at all, so it is the opacity that keeps it from reading as a flyover)
        const f = fades.get(full)!;
        fades.set(twin.id, o.tunnel ? { ...f, max: f.max * TUNNEL_XRAY } : f);
        for (const d of dyn.filter((x) => x.id === full)) dyn.push({ ...d, id: twin.id });
      }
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
      else add(`net.${L.id}.case`, { source: roads, minzoom: 15, layout: sorted, paint: { 'line-color': L.kerb } }, { filter: lvl, w: [['+', ['get', 'w'], L.kw] as unknown as Expr], fade: [15.2, 16, 0.9 * L.a], tunnel: L.lv < 0, ground: L.lv === 0 });
      // the kerb of a bridge on the deck lines: the carriageway's band (0.7 m each side, as the flat kerb polygon and the deck had it), under the surface
      if (L.lv >= 1) add(`net.${L.id}.case.deck`, { source: deckRoads, minzoom: 15, layout: sorted, paint: { 'line-color': L.kerb } }, { filter: all(lvIs(L.lv), notPath), w: [['+', ['get', 'w'], 1.4] as unknown as Expr], fade: [15.2, 16, 1], deckOnly: true });
      add(`net.${L.id}.surf`, { source: roads, minzoom: 15, layout: sorted, paint: { 'line-color': L.lv === 0 ? L.surf : surfColour(L.surf) } }, { filter: lvl, w: [['get', 'w'] as unknown as Expr], fade: [15.2, 16, L.a], bridge: L.lv >= 1, tunnel: L.lv < 0, ground: L.lv === 0 });
      if (!L.marks) return;
      for (const [m, [d, g]] of Object.entries(MID)) {
        add(`net.${L.id}.mid-${m}`, { source: marks, minzoom: 16.4, paint: { 'line-color': WHITE } }, { filter: all(lvIs(L.lv), ['==', ['get', 'mid'], m] as unknown as Expr), w: [MID_W, 0.7], ...(g ? { dash: [d / MID_W, g / MID_W] as [number, number] } : {}), fade: [16.4, 17, 0.75], bridge: L.lv >= 1, ground: L.lv === 0 });
      }
    };
    // footways and cycle ways lie UNDER the roads (a mapped crossing then shows as the road, not as a pale bar across it)
    const pathLayer = () => {
      add('net.paths', { source: roads, minzoom: 15, layout: sorted, paint: { 'line-color': surfColour(FOOT) } }, { filter: all(isPath, lvIs(0)), w: [['get', 'w'] as unknown as Expr], fade: [15.2, 16, 0.95], ground: true });
      add('net.steps', { source: roads, minzoom: 16, layout: { 'line-cap': 'butt' }, paint: { 'line-color': STEPS } }, { filter: all(['==', ['get', 'cls'], 'steps'] as unknown as Expr, lvIs(0)), w: [['get', 'w'] as unknown as Expr], dash: [0.2, 0.2], fade: [16, 16.8, 0.9], ground: true });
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
        'icon-image': ['concat', arrowId(''), ['coalesce', ['get', 'k'], 's']] as unknown as string, 'icon-rotate': ['get', 'rot'], 'icon-allow-overlap': true, 'icon-ignore-placement': true,
        'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map',
        'icon-size': arrowSize(k),
      },
      paint: {},
    }, { fade: [ARROW_FROM, 16.4, 0.7], bridge: true, mixed: true });
    dyn.push({ id: `${ctx.id}.oneway`, prop: 'icon-size', make: arrowSize });

    // zebra crossings derived from the network (a footway crossing a street): 
    add('zebra.derived', { source: zebras, type: 'fill', minzoom: 15.5, paint: { 'fill-color': ZEBRA, 'fill-antialias': true } }, { fade: [15.5, 16.2, 0.95], bridge: true, mixed: true });

    for (const s of specs) ctx.map.addLayer(s, 'lines');
    // Where Orbis Pro has the lines of the decks on the map (`bridgesCovered`: set once they are on screen) the flat bridges leave out their `br` features there;
    // a layer of ground and bridge features (arrows, zebras) leaves out those of level 0 while the stage has built the streets at ground level
    const NOT_GROUND: Expr = ['!=', ['get', 'lv'], 0] as unknown as Expr;
    const NOT_BRIDGE: Expr = ['!=', ['get', 'br'], 1] as unknown as Expr;
    const NO_FEATURE: Expr = ['==', ['get', 'lv'], -9] as unknown as Expr;
    const KERB_POLYGONS = /\.net\.[bc]\.case$/;
    const stopBridges = effect(() => {
      const covered = bridgesCovered.value;
      const outside = covered ? (outsideDecks(['==', ['get', 'br'], 1], covered.footprint) as unknown as Expr) : null;
      const solid = roadsChannel.presented.value;
      for (const [id, own] of flatBridge) {
        if (!ml.getLayer(id)) continue;
        // while the stage draws the streets it draws every bridge way too (where no deck carries it, as a ground street): no flat `br` feature stays, inside the
        // decks' corridors or not; the kerb polygons (a bridge each) go whole
        const parts = solid
          ? [own, mixed.has(id) ? NOT_GROUND : null, NOT_BRIDGE, KERB_POLYGONS.test(id) ? NO_FEATURE : null].filter((f): f is Expr => !!f)
          : [own, outside].filter((f): f is Expr => !!f);
        ml.setFilter(id, (parts.length > 1 ? all(...parts) : parts[0] ?? null) as never);
      }
    });
    // the flat tunnels likewise, from zoom 15 on (where the twins are drawn): a layer that draws only tunnels is muted once every tunnel of the view is covered, else its
    // filter leaves out the tunnels within the corridors of the covered ones
    const tunnelZoom = signal(ml.getZoom() >= TUNNEL_TWIN_ZOOM);
    const onTunnelZoom = () => { tunnelZoom.value = ml.getZoom() >= TUNNEL_TWIN_ZOOM; };
    ml.on('zoom', onTunnelZoom);
    const mutedTunnels = new Set<string>();
    const IS_TUNNEL: Expr = ['==', ['get', 'lv'], -1] as unknown as Expr;
    const stopTunnels = effect(() => {
      const covered = tunnelZoom.value ? tunnelsCovered.value : null;
      const outside = covered && !covered.complete ? (outsideDecks(IS_TUNNEL, covered.footprint) as unknown as Expr) : null;
      for (const [id, own] of flatTunnel) {
        if (!ml.getLayer(id)) continue;
        const mute = !!covered?.complete;
        if (mute !== mutedTunnels.has(id)) { ml.setLayerMuted(id, mute); if (mute) mutedTunnels.add(id); else mutedTunnels.delete(id); }
        ml.setFilter(id, (outside ? (own ? all(own, outside) : outside) : own ?? null) as never);
      }
    });
    const ids = specs.map((s) => s.id);
    // Orbis Pro stands the streets at ground level in 3D (`roadsChannel.presented`): the flat roads, footways, centre lines and dashes of the steps of level 0 step
    // aside. The bridges (own layers and twins), the dim tunnels below ground and the raised roads that are no bridge stay.
    const stopRoads3d = effect(() => {
      const solid = roadsChannel.presented.value;
      for (const id of ground) if (ml.getLayer(id)) ml.setLayoutProperty(id, 'visibility', solid ? 'none' : 'visible');
    });
    // the bridges and tunnels for the 3D stage (Orbis Pro), from the same tiles
    let stopBridgeSource: (() => void) | undefined;
    // The 3D streets stand on the terrain: while the layer is switched on (not only running in the background of Erkunden) with Orbis Pro, it
    // holds the terrain on. Without it they are drawn over the flat map as high as they stand over the ground under them, which makes a level
    // bridge over a cutting a hump. (karten/active is loaded late: it reads the layer registry, which reads this file.)
    const want3d = computed(() => proAvailable && proEnabled.value);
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

    // ---- the lines of the decks (Orbis Pro, with "3D-Brücken" on) ----------------------------------------------------------------------------------------
    // Without them nothing of this exists: no source, no twin layer, no muted layer, no clip. The stage gives the lines (`deckLines`); they go to two sources
    // (roads, centre lines) read by the twins of the flat bridge layers, and the road names on the bridges to a third (a label layer per road label layer of the
    // basemap). The twins stand right above the stage in the stack: the stage draws the slab first, the lines are drawn over it (the fork lifts them towards the camera).
    const labelTwinIds = new Set<string>();
    let twinsOn = false;
    let lastLines: typeof deckLines.value = null;
    let drawnLines: typeof deckLines.value = null;
    let cancelDraw: (() => void) | undefined;
    let lastLabels = '';
    const aboveStage = (layerIds: string[]) => {
      const layers = ml.getStyle()?.layers ?? [];
      const at = layers.findIndex((l) => l.id === 'slot:points');
      const anchor = at >= 0 ? layers.slice(at + 1).find((l) => !layerIds.includes(l.id))?.id : undefined;
      if (anchor) for (const id of layerIds) if (ml.getLayer(id)) ml.moveLayer(id, anchor);
    };
    const refreshWidths = (layerIds: readonly string[]) => {
      for (const d of dyn) if (layerIds.includes(d.id) && ml.getLayer(d.id)) ml.setPaintProperty(d.id, d.prop as never, d.make(k) as never);
    };
    const setData = (id: string, data: unknown) => (ml.getSource(id) as GeoJSONSource | undefined)?.setData(data as never);
    /** whether the twin layers are on the map (a signal, for `stopSurfaces`) */
    const twinsLive = signal(false);
    const enableTwins = () => {
      if (twinsOn) return;
      twinsOn = true;
      // not simplified: the points of a profile lie on the line, and a vertex the tiling dropped would take its height with it
      for (const id of [deckRoads, deckMarks]) ctx.map.addSource(id, { type: 'geojson', data: EMPTY as never, tolerance: 0 });
      for (const t of twins) ctx.map.addLayer(t, 'labels');
      const mine = twins.map((t) => t.id);
      aboveStage(mine);
      refreshWidths(mine);
      applyOpacity(ctx.opacity.peek());
      twinsLive.value = true;
    };
    /** the surface twins that are muted now */
    const mutedSurfaces = new Set<string>();
    const disableTwins = () => {
      cancelDraw?.();
      cancelDraw = undefined;
      lastLines = drawnLines = null;
      lastLabels = '';
      if (!twinsOn) return;
      twinsOn = false;
      twinsLive.value = false;
      mutedSurfaces.clear();
      ctx.map.remove({ layers: [...labelTwinIds, ...twins.map((t) => t.id)].reverse(), sources: [deckLabels, deckRoads, deckMarks] });
      labelTwinIds.clear();
    };
    /** the road name layers of the basemap get a twin each on the label source (derived from them, so a basemap's labels look the same on a bridge); styles swap, so this is asked again */
    const syncLabels = () => {
      if (!twinsOn || !lastLines) return;
      const found = new Map<string, LayerSpecification>();
      for (const l of ml.getStyle()?.layers ?? []) {
        if (l.id.endsWith('.deck')) continue;
        const twin = labelTwin(l as LayerSpecification, deckLabels);
        if (twin) found.set(twin.id, twin);
      }
      if (!ml.getSource(deckLabels)) ctx.map.addSource(deckLabels, { type: 'geojson', data: EMPTY as never, tolerance: 0 });
      // a twin whose label layer went (a basemap swap) or is not shown any more goes too
      const gone = [...labelTwinIds].filter((id) => !found.has(id));
      if (gone.length) { ctx.map.remove({ layers: gone }); for (const id of gone) labelTwinIds.delete(id); }
      const fresh: string[] = [];
      for (const [id, twin] of found) if (!ml.getLayer(id)) { ctx.map.addLayer(twin, 'labels'); labelTwinIds.add(id); fresh.push(id); }
      if (fresh.length) aboveStage([...fresh]);
      const lines = lastLines;
      const features = ml.querySourceFeatures('ofm', { sourceLayer: 'transportation_name', filter: ['==', ['get', 'brunnel'], 'bridge'] as never });
      const data = labelFeatures(features as never, lines);
      const sig = `${lines.lines.length}:${data.features.length}:${JSON.stringify(data.features).length}`;
      if (sig !== lastLabels) { lastLabels = sig; setData(deckLabels, data); }
    };
    const onLabelsMove = () => { if (twinsOn && lastLines) syncLabels(); };
    ml.on('moveend', onLabelsMove);
    // The stage draws the road surface everywhere (`roadsChannel.presented`): ground, ramps, bridge decks, footways, with the kerb and the markings, as ONE network
    // (the two renderers did not match at the ends of a bridge). The twins of the deck lines that draw the same (kerb, road, footway, centre lines) are muted then; the
    // labels on the decks and the tunnels' roads stay. Without the stage's streets (no Pro, not built yet) they draw as before.
    const stopSurfaces = effect(() => {
      const mute = roadsChannel.presented.value;
      if (!twinsLive.value) return;
      for (const id of deckSurfaces) {
        if (!ml.getLayer(id) || mute === mutedSurfaces.has(id)) continue;
        ml.setLayerMuted(id, mute);
        if (mute) mutedSurfaces.add(id); else mutedSurfaces.delete(id);
      }
    });
    const stopDeck = effect(() => {
      const lines = want3d.value ? deckLines.value : null;
      const footprints = bridgeGroupFootprints.value;
      const tunnels = tunnelFootprints.value;
      if (!lines) { disableTwins(); bridgesCovered.value = null; tunnelsCovered.value = null; return; }
      enableTwins();
      if (lines === lastLines) {
        // the same lines, other corridors (the view moved): they are on screen already
        if (drawnLines === lines) { bridgesCovered.value = coverOf(lines, footprints); tunnelsCovered.value = coverOfTunnels(lines, tunnels); }
        return;
      }
      lastLines = lines;
      const features = deckFeatures(lines);
      setData(deckRoads, features.roads);
      setData(deckMarks, features.marks);
      lastLabels = '';
      syncLabels();
      // the flat bridges step aside when the lines are drawn, not before
      cancelDraw?.();
      cancelDraw = afterDrawn(ml, [deckRoads, deckMarks], () => {
        cancelDraw = undefined;
        drawnLines = lines;
        bridgesCovered.value = coverOf(lines, bridgeGroupFootprints.peek());
        tunnelsCovered.value = coverOfTunnels(lines, tunnelFootprints.peek());
      });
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
    // width and lanes of the streets (nothing is asked of the network where the file does not exist). The first build does not wait long for them
    const roadHints = new RoadHintSource();
    const HINT_WAIT_MS = 1500;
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
        roadsChannel.publish(() => [roadNetSample(net, box, id, hints, debug.peek())]);
      });
    };
    const resend = () => { sent = undefined; send(); };
    // the debug view of the stage: the option, or `?strassendebug` in the address (dev server only)
    const inAddress = import.meta.env.DEV && typeof location !== 'undefined' && location.search.includes('strassendebug');
    const debug = computed(() => import.meta.env.DEV && (inAddress || ctx.options.value.debug === true));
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
        const { _z, _x, _y } = f as unknown as { _z: number; _x: number; _y: number };
        const parts = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
        for (const coords of parts) if (coords.some(inView)) raw.push({ cls, oneway: Number(p.oneway) || 0, level: levelOf(p), coords, bridge: p.brunnel === 'bridge', tile: [_z, _x, _y] });
      }
      const mine = ++seq; // an answer still on its way is for other roads: dropped
      const asked = roadHints.around(area).then((t) => t.flat(), () => []);
      const hints = await Promise.race([asked, new Promise<null>((done) => setTimeout(done, HINT_WAIT_MS, null))]);
      if (hints === null) void asked.then((h) => { if (h.length && !dead) { dirty = true; schedule(); } });
      if (mine !== seq) return;
      const signature = `${roadSignature(raw)}:${hints?.length ?? 0}`;
      if (signature === madeOf) { built = area; send(); return; }
      const c = ml.getCenter();
      try {
        const net = await runParser('roadNet', { roads: raw, lon0: c.lng, lat0: c.lat, hints: hints ?? [] }, { signal: ctx.signal });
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
    const stopD3 = effect(() => { want3d.value; debug.value; resend(); });
    schedule();

    ctx.status({ state: 'ready', note: 'Fahrbahnen und Markierungen aus den Kartenkacheln (ohne OpenStreetMap-Detailabfrage)' });
    const applyOpacity = (o: number) => {
      for (const [id, f] of fades) {
        if (!ml.getLayer(id)) continue;
        const v = ['interpolate', ['linear'], ['zoom'], f.z0, 0, f.z1, Math.max(0.03, f.max * o)];
        if (f.prop === 'icon-opacity') ml.setPaintProperty(id, 'icon-opacity', v as never);
        else ml.setPaintProperty(id, f.prop as never, v as never);
      }
    };
    const stopOpacity = effect(() => applyOpacity(ctx.opacity.value));
    return { destroy: () => { dead = true; stopTerrain?.(); releaseTerrain?.(); stopOpacity(); stopBridges(); stopRoads3d(); stopPro(); stopDeck(); stopSurfaces(); stopTunnels(); ml.off('zoom', onTunnelZoom); disableTwins(); bridgesCovered.value = null; tunnelsCovered.value = null; ml.off('moveend', onLabelsMove); stopBridgeSource?.(); stopListener(); stopD3(); roadsChannel.reset(); ml.off('moveend', onMove); ml.off('moveend', schedule); ml.off('sourcedata', onSource); clearTimeout(netTimer); ml.off('styleimagemissing', onMissing); ctx.map.remove({ layers: [...ids].reverse(), sources: [roads, marks, kerbs, zebras, arrowPts] }); } };
  },
});
