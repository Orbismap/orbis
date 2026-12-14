// The contract between the base app and an extension (e.g. Orbis Pro). This file is the ONLY thing an extension may
// import from the base, and only as types (`import type`). Everything else it needs arrives through the `ExtensionHost`.
// Keep it narrow: when the extension moves into its own repository, this file is what gets copied or published as a
// types package. No three.js here, no imports of base internals beyond types.
import type { ReadonlySignal } from '@preact/signals';
import type { CustomLayerInterface, Map as MlMap } from 'maplibre-gl';
import type { IconName } from '../ui/icons/names';
import type { Actor, ActorSample, EngineLayout, Phase, ReplayEvent, Shot, ShotView, Tower } from '../replay/types';

// Replay mode (rewatching a past event): the data types are plain data without any drawing, so they are part of the contract.
export type { Actor, ActorSample, EngineLayout, Phase, ReplayEvent, Shot, ShotView, Tower };

/** One tracked moving object (aircraft) as the base layer knows it. Positions are the last report, not extrapolated. */
export interface TrackSample {
  id: string;
  lng: number;
  lat: number;
  /** barometric altitude in metres, 0 on the ground */
  altM: number;
  /** degrees clockwise from north; undefined when unknown */
  track?: number;
  /** m/s over ground */
  speedMs: number;
  /** vertical rate in m/s, negative: descending */
  vrMs: number;
  ground: boolean;
  /** rotorcraft */
  heli: boolean;
  /** ADS-B emitter category (A1 … A7, B…), '' when unknown */
  category: string;
  /** ICAO aircraft type designator (B738, A320 …), when known; selects a detailed 3D model */
  type?: string;
  emergency: boolean;
  military: boolean;
  /** colour of the 2D icon as '#rrggbb' (altitude, military, emergency), so both presentations agree */
  color: string;
  /** callsign (or registration), for labels; may be empty */
  label: string;
  /** time of the position fix, ms since epoch */
  t: number;
  /** from the detailed live view (not the overview snapshot): an aircraft first seen live snaps to its true place */
  live?: boolean;
}

/** One tracked ship (AIS) as the base layer knows it. Positions are the last report, not extrapolated. */
export interface ShipSample {
  /** MMSI as a string, the id the layer uses for its cards */
  id: string;
  lng: number;
  lat: number;
  /** course over ground in degrees clockwise from north; undefined when unknown */
  course?: number;
  /** true heading (where the bow points) in degrees; undefined when unknown (AIS 511) */
  heading?: number;
  /** m/s over ground */
  speedMs: number;
  /** under way (AIS speed of at least 0.5 kn), the layer's own notion; false: at rest, speed and course mean nothing */
  moving: boolean;
  /** ship class id of the layer's legend: passenger, cargo, tanker, fishing, pleasure, special or other */
  cls: string;
  /** colour of the class as '#rrggbb' (2D icon and legend), so both presentations agree */
  color: string;
  /** name, or `MMSI …` when the ship has none */
  label: string;
  /** length in metres from AIS static data; undefined when unknown */
  lenM?: number;
  /** beam in metres from AIS static data; undefined when unknown */
  beamM?: number;
  /** time of the position fix, ms since epoch */
  t: number;
}

/** One power tower (pylon or pole) as the vector tiles give it; the extension works out model and height itself. */
export interface PowerTowerSample {
  kind: 'tower';
  /** unique within the layer: the position (the tiles carry no OSM ids) */
  id: string;
  lng: number;
  lat: number;
  /** OSM tags as the tiles carry them (`structure`, `design`, `material`, `type`, `height`, `angle` …) */
  tags: Record<string, unknown>;
}

/** One overhead power line (a way, or the part of it inside a tile) as the vector tiles give it. */
export interface PowerLineSample {
  kind: 'line';
  /** OSM id (a long way comes in several parts, hence not unique on its own) */
  id: string;
  /** [lon, lat] of the line, continuous (no jump at ±180°) */
  points: [number, number][];
  /** voltage in kV, 0 when unknown */
  voltageKv: number;
  /** colour of the 2D line as '#rrggbb' (by voltage), so both presentations agree */
  color: string;
  /** number of circuits (systems), undefined when untagged */
  circuits?: number;
}

/** What the power grid channel carries: towers and overhead lines, to be connected by the extension. */
export type PowerGridSample = PowerTowerSample | PowerLineSample;

/** One weather balloon (radiosonde) as it last reported. */
export interface BalloonSample {
  /** serial number */
  id: string;
  lng: number;
  lat: number;
  /** metres above sea level */
  altM: number;
  /** drift over ground, m/s */
  speedMs: number;
  /** direction of the drift (degrees), undefined when unknown */
  course?: number;
  /** vertical speed in m/s, negative falling */
  climbMs: number;
  /** on its balloon (rising or floating), falling on its parachute, or on the ground */
  state: 'balloon' | 'chute' | 'landed';
  /** colour of the altitude as '#rrggbb' (2D icon and legend), so both presentations agree */
  color: string;
  /** time of the position fix, ms since epoch */
  t: number;
}

/** One wind turbine as the OpenInfraMap tiles give it (OpenStreetMap `power=generator`, `source=wind`); the extension works out its size and model itself. */
export interface WindTurbineSample {
  /** unique within the layer: the OSM id */
  id: string;
  lng: number;
  lat: number;
  /** rated power in MW, undefined when untagged (the tiles carry no hub height or rotor diameter) */
  outputMw?: number;
  /** the weather model's wind there at the selected time, 10 m above the ground; undefined while not loaded */
  wind?: { speedMs: number; fromDeg: number };
}

/** One tree as the tiles give it (OpenStreetMap `natural=tree`, or a point on a `tree_row` / `hedge` line); the extension works out the model itself. */
export interface TreeSample {
  /** unique within the layer: the position (the tiles carry no OSM ids) */
  id: string;
  lng: number;
  lat: number;
  /** height in metres, undefined when untagged */
  heightM?: number;
  /** trunk circumference in metres, undefined when untagged */
  circumferenceM?: number;
  leafType?: 'broadleaved' | 'needleleaved';
  leafCycle?: 'evergreen' | 'deciduous';
  /** a bush of a hedge (barrier=hedge) rather than a tree */
  hedge?: boolean;
  /** genus in lower case ("quercus"), the first word of the species tag */
  genus?: string;
}

/**
 * One building or building part as OpenStreetMap maps it (`building=*`, `building:part=*`): its footprint and the tags the
 * extension needs to model walls and roof (Simple 3D Buildings). The extension works out heights and shapes itself.
 */
export interface BuildingSample {
  /** `w123` (way) or `r456` (relation); a multipolygon with several outer rings gets `r456.1`, `r456.2` … */
  id: string;
  /** an OSM `building:part` (no `building` tag): drawn on its own, and it replaces the outline of the building it lies in */
  part: boolean;
  /** outer ring first, then holes; [lng, lat], closed or not */
  rings: [number, number][][];
  /** the OSM tags that matter for the model (`height`, `roof:shape`, `building:colour` …) */
  tags: Record<string, string>;
}

/**
 * One bridge or tunnel as the road network has it (`brunnel=bridge|tunnel` of the vector tiles): its centre line and what the extension needs to stand a deck on it.
 * Pieces cut at tile borders are already joined. OpenStreetMap carries no heights, the extension works them out from the terrain.
 */
export interface BridgeSample {
  /** stable for the same bridge while it stays in view */
  id: string;
  /**
   * The group of bridges that are solved together: pieces that meet end to end, decks side by side (the carriageways, a sidewalk), decks over each
   * other. The same for all of them, the hash of their geometry: it does not depend on the view, the tiles loaded or the order. A group is published
   * whole or not at all.
   */
  group: string;
  /** the centre line, [lng, lat], on a grid of 1e-7 degrees, the end with the smaller longitude first */
  line: [number, number][];
  kind: 'road' | 'path' | 'rail';
  /** width of the carriageway in metres */
  widthM: number;
  /** OSM `layer`: 1 and up on a bridge (1 when untagged), -1 and down in a tunnel */
  layer: number;
  /** the pattern of the centre line (as the flat road markings have it: dash and gap by road class), empty: none */
  mid: '' | 'a' | 'b' | 'c' | 'd' | 's';
  /** a tunnel: nothing of it shows but its portals */
  tunnel: boolean;
  /** a tunnel: whether it comes up to the ground at the start and at the end of `line` (a portal is built there) */
  portals: [boolean, boolean];
  /** a bridge: whether the start and the end of `line` meet a road or track at ground level (the deck rests on the ground there) */
  grounded: [boolean, boolean];
  /** a bridge: the ends of other bridges that meet the start and the end of `line` (a long bridge is mapped in several ways, and the deck runs on through them) */
  joins: [{ id: string; end: 0 | 1 }[], { id: string; end: 0 | 1 }[]];
  /** a bridge: stretches of the line (metres from its start) and the headroom under the deck each needs, metres above the ground (a road, a railway, a river, open water under it) */
  needs: { from: number; to: number; clr: number; on: 'line' | 'water' }[];
  /** a bridge: the road or track at ground level that goes on from the start and from the end (starting there, [lng, lat]); the ramp up to the deck is built along it */
  approach: [[number, number][] | null, [number, number][] | null];
  /** a footway-class piece that is a cycle way (OFM `subclass=cycleway`): the deck draws it in the cycle colour, as the flat layer does; absent: not */
  cycle?: boolean;
  /** a bridge mapped as an area too (`man_made=bridge`): its outline [lng, lat], which the deck fills out to (the sidewalks, the width of the structure); null: none */
  area: [number, number][] | null;
  /** what the OSM hint tiles (`brunnel`, `features/bruecken3d/hints.ts`) say of this piece; undefined: nothing, or there are no hint tiles */
  hints?: BridgeHints;
}

/** What the hint tiles say of a bridge piece: it is the first rule of the solver (`pro/bruecken/`), what it wins over is guessed. */
export interface BridgeHints {
  /** the outline of the bridge (`man_made=bridge`) the piece lies in: OSM id ('w123', 'r45'), its rings near the piece [lng, lat], and the zoom-14 tiles all of it stands on */
  outline?: { id: string; rings: [number, number][][]; tiles: [number, number][] };
  /** height of the bridge (m, `height` of the outline) */
  height?: number;
  /** headroom under the deck for ships (m, the larger of the clearances) */
  clearance?: number;
  /** `bridge:structure` (beam, arch, suspension, truss …) and `bridge:support`: carried through, used for the looks later */
  structure?: string;
  support?: string;
}

/** What the hint tiles say of a flight of steps, for the direction of its line. */
export interface StepHints {
  /** 'up': the end of the line is the top */
  incline?: 'up' | 'down';
  stepCount?: number;
  /** left and right as seen going up */
  handrail?: 'both' | 'left' | 'right' | 'center' | 'no';
  /** a ramp beside the steps (bicycles, prams) */
  ramp?: boolean;
}

/**
 * The streets at ground level of the view as the road markings draw them (`layers/verkehr/strassenmarkierungen.ts`): smoothed, joined at their
 * junctions, with the markings already cut where they must stop. The extension stands them on its ground as one system with the bridges, the
 * ramps up to them and the steps. Lines are [lng, lat]; widths in metres. `level` is the OSM layer (-1 below ground, 0 ground, 1+ raised);
 * `bridge` lines are the bridges of `BridgeSample` again (a deck is built for those).
 */
export interface RoadNetSample {
  id: string;
  /** show the debug view of what is built (`pro/bruecken/debug.ts`) */
  debug?: boolean;
  roads: { line: [number, number][]; cls: string; width: number; mid: '' | 'a' | 'b' | 'c' | 'd' | 's'; level: number; path: boolean; bridge: boolean; /** steps: what the hint tiles say of them */ hints?: StepHints }[];
  /** centre lines, already cut at junctions, crossings and arrows */
  marks: { line: [number, number][]; /** the pattern (`render/roadmarks.ts`) */ mid: 'a' | 'b' | 'c' | 'd' | 's' | 't' | 'y' | 'x' | 'g' | 'e' | 'u' | 'p'; level: number; bridge: boolean }[];
  /** lane arrows: `rot` in degrees clockwise from north; `kind` the directions ('s' straight on, 'l', 'r', 'ls', 'sr', 'lr', 'lsr'; none: 's') */
  arrows: { at: [number, number]; rot: number; level: number; bridge: boolean; kind?: string }[];
  /** zebra crossings and hatched areas: the stripes, each a ring (not closed) */
  zebras: { stripes: [number, number][][]; level: number; bridge: boolean }[];
  /** measured carriageways on the ground (rings, the first the outline): they lie over the streets, whose widths are estimates */
  areas?: [number, number][][][];
}

/**
 * One road or footway as a line MapLibre draws (`pro/bruecken/lines.ts`): a deck, the solved piece with the ramps up to it as ONE line, no jump where they meet;
 * a tunnel from portal to portal (`pro/bruecken/tunnels.ts`), under the terrain. With the height of its
 * surface at every vertex (`z`: absolute, metres above sea level in the DEM's datum). The base writes them as the fork's `line-elevation-profile`
 * (`ext/profile-codec.ts`: the points of the profile are the vertices of `line`).
 */
export interface DeckLine {
  /** stable for the same piece (the id of the bridge piece) */
  id: string;
  /** the group of bridges it belongs to (`BridgeSample.group`) */
  group: string;
  /** [lng, lat] on the 1e-7 degree grid of the profile */
  line: [number, number][];
  /** the height of the surface at every vertex of `line` (m above sea level) */
  z: number[];
  kind: 'road' | 'path';
  /** a path that is a cycle way (`BridgeSample.cycle`): drawn in the cycle colour; absent: not */
  cycle?: boolean;
  /** width of the carriageway or footway in metres */
  width: number;
  /** the centre line pattern, as in `BridgeSample` (empty: none) */
  mid: '' | 'a' | 'b' | 'c' | 'd' | 's';
  /** the level of the road tiles: 1 on a bridge, 2 on a bridge over a bridge, -1 in a tunnel */
  level: number;
}

/** What the extension gives the base to draw on the decks: the lines, and the groups the stage has built volumes for (the flat copy of their bridges steps aside). */
export interface DeckLines {
  lines: DeckLine[];
  /** the bridge groups (`BridgeSample.group`) the build covers whole: their lines are in `lines`, their volumes on the stage */
  groups: string[];
  /** the tunnels (`BridgeSample.id`) that have a line in `lines` (level -1): their flat copy steps aside from zoom 15 */
  tunnels: string[];
}

/** The colours of a road at street scale, sRGB hex. */
export interface RoadColours {
  asphalt: string;
  /** white paint: centre lines, arrows */
  mark: string;
  foot: string;
  cycle: string;
  /** the kerb beside the asphalt, at ground level and on a bridge */
  kerb: string;
  bridgeKerb: string;
}

/** One 3D landmark model (a low-poly GLB that stands in for the OpenStreetMap building(s) at its place). */
export interface LandmarkSample {
  id: string;
  name: string;
  lng: number;
  lat: number;
  /** metres up (positive) or down from the lowest ground under the footprint; what ends up below the ground is not seen */
  elevationM: number;
  /** a structure that may be built over the terrain, its supports down to the ground at their own feet (bridge, coaster) */
  overTerrain: boolean;
  /** the model is drawn from this zoom on */
  minZoom: number;
  /** height of the model in metres, 0 when unknown */
  heightM: number;
  /** absolute URL of the GLB (metres; X east, Y up, Z south; its bearing and scale are already baked in, it is placed as it is) */
  url: string;
  /** [west, south, east, north] of its footprint */
  bounds: [number, number, number, number];
  /** the finer model some landmarks have, for the close view */
  detail?: { url: string; minZoom: number };
  /** feature ids these buildings have in the OpenFreeMap tiles (the base hides them, the model has priority) */
  osmIds: number[];
}

/** One streamed 3D tileset (a city model) the base layer offers; the extension loads and draws it. */
export interface TilesetSample {
  /** unique within the layer */
  id: string;
  name: string;
  /** URL of the root `tileset.json` */
  url: string;
  /** [west, south, east, north] in degrees */
  bbox: [number, number, number, number];
  /** [lng, lat] the tileset is anchored at (middle of the bbox) */
  center: [number, number];
  /** source line to show while the tileset is visible */
  attribution: string;
  license: string;
  /** shift in metres added to the tileset's heights (ellipsoid vs. sea level), 0 when none */
  heightOffsetM?: number;
  /** Streamed through Cesium ion with the user's own token (`url` is then empty). */
  ion?: { assetId: number; token: string };
  /** Covers the world: `bbox` and `center` are ignored, the tileset is anchored at the middle of the view while it is looked at. */
  global?: boolean;
}

/** What the extension reports about the streamed tilesets (for the status of the layer). */
export interface TilesetsState {
  /** tiles are on their way */
  loading: boolean;
  /** set when nothing could be loaded (host down, blocked, 404) */
  error?: string;
  /** the same for the Cesium ion tilesets (a separate message: it concerns another layer than the Plateau models) */
  ionError?: string;
  /** root requests of Cesium ion this month (the free plan allows 1,000), when known */
  ionRoots?: number;
}

/** A button an extension adds to the inspector card of a selected object. */
export interface CardAction {
  id: string;
  label: string;
  icon?: IconName;
  /** shown as pressed */
  active?: boolean;
  run(): void;
}

/**
 * Channel for moving objects (`T`: aircraft by default). A base layer publishes, an extension listens. Everything on this side is the
 * extension's view of it: it never sees the layer, only its data, its selection and what it may do with it.
 */
export interface TracksChannel<T = TrackSample> {
  /** True while at least one extension listens. Publishing is free otherwise. */
  readonly listening: boolean;
  /**
   * Calls `fn` with the latest list now (if any) and after every publish. Returns the unsubscribe function.
   * `replace`: the list is the new truth (the filter changed): objects missing from it are gone at once, not after a grace time.
   */
  subscribe(fn: (items: readonly T[], replace?: boolean) => void): () => void;
  /** Id of the object whose card the inspector shows, or null. */
  readonly selectedId: ReadonlySignal<string | null>;
  /** Opens the real card of the layer for this object (null: clears the selection). */
  select(id: string | null): void;
  /**
   * The extension presents the objects itself: the layer hides its own icons and labels (data and polling stay).
   * Returns the function that gives the presentation back. Calls nest; 2D is back when the last one released.
   */
  present(): () => void;
  /** Adds buttons to the card of a selected object; call `changed()` when label or state of an action changed. */
  contributeActions(provider: (id: string) => CardAction[]): { changed(): void; dispose(): void };
}

/** An object the follow camera keeps in the middle: an aircraft (`flug`, ICAO hex), a ship (`schiff`, MMSI) or a weather balloon (`ballon`, serial). Also what the URL carries (`f=flug:3c6444`). */
export interface FollowRef {
  kind: 'flug' | 'schiff' | 'ballon';
  id: string;
}

/** The replay mode as the extension sees it: the open event and its playhead. The base owns the time. */
export interface ReplayChannel {
  /** the event being replayed, null: replay mode is off */
  readonly event: ReadonlySignal<ReplayEvent | null>;
  /** playhead, seconds after the event's T-0 */
  readonly t: ReadonlySignal<number>;
  readonly playing: ReadonlySignal<boolean>;
  /** the phase at the playhead */
  readonly phase: ReadonlySignal<Phase | null>;
  /** counts jumps of the playhead (scrubbing): the camera snaps instead of gliding */
  readonly seeks: ReadonlySignal<number>;
  /** event seconds per real second right now */
  readonly speed: ReadonlySignal<number>;
  /** the vehicle (actor id) the viewer picked to look at, null: the director's shot */
  readonly focus: ReadonlySignal<string | null>;
  setFocus(id: string | null): void;
  /** The camera shot at the playhead (worked out by the base), null while its target does not exist. */
  shot(): ShotView | null;
  /** Called after every step of the playhead, in the same frame; returns the remover. */
  onFrame(fn: (t: number, dtReal: number) => void): () => void;
}

// What an extension may ask of the terrain: shapes the elevation tiles are reshaped by (`map/shape-dem.ts`) before the map gets them, so that the ramps,
// the ends of bridges, the cuttings before tunnel portals and the ends of stairs meet the ground. Plain data (numbers, arrays): they are made in a worker
// and sent to the tile worker. All places are metres east (x) and north (y) of the anchor of their group, [lng, lat], at 111 200 m a degree of latitude
// (and that times cos(latitude of the anchor) of longitude): a shape is a function of the position, never of a pixel, so neighbouring tiles and every zoom
// shape the same ground.

/** A road bed: the terrain is raised (only up) to `z` along the line, across `half` to each side and a sloping shoulder beyond. `line` is x0,y0,x1,y1,…; `z` one height per point. */
export interface BedShape { kind: 'bed'; line: number[]; z: number[]; half: number; /** the ground under each point as the solver read it: a place much lower than that (a river, a pit) is not filled */ g?: number[] }
/**
 * A level pad at the end of a bridge (`pad`) or a flight of steps (`stairs`): the terrain becomes `z` (cut or fill) on a rectangle that starts at (x, y)
 * and reaches `len` metres along the unit vector (dx, dy), `half` to each side; it blends into the surroundings over `blend` metres. Behind the start
 * (under the deck) it fades out within a metre or two.
 */
export interface PadShape { kind: 'pad' | 'stairs'; x: number; y: number; dx: number; dy: number; z: number; half: number; len: number; blend: number; /** the ground at the end as the solver read it: ground that differs from `z` by much more than from this is not touched */ g?: number }
/** The cutting before a tunnel portal: the terrain is lowered (only down) to `z` along the line, which starts at the portal and leads out, with sloped sides. Nothing is changed behind the portal. */
export interface CutShape { kind: 'cut'; line: number[]; z: number[]; half: number }
/**
 * The bridge taken out of the terrain model: the elevation tiles contain the bridges themselves (a ridge from the water up to the deck), so the terrain is lowered (only
 * down) to `z` (the ground without the bridge, one height per point) along the line, across `half` to each side and a short blend beyond.
 */
export interface DigShape { kind: 'dig'; line: number[]; z: number[]; half: number; /** shaped after the beds and pads (a street: nothing raised beside it is to lie over it) */ late?: boolean }
/** Level ground under a whole place (`ShapeGroup.areas`, shaped after the pads): the terrain becomes `z` inside the rings (even-odd: a ring inside another is a hole) and meets its surroundings within `blend` metres. `rings` are flat x0,y0,x1,y1,… lists. */
export interface AreaShape { rings: number[][]; z: number; blend: number }
export type TerrainShape = BedShape | PadShape | CutShape | DigShape;

/** The shapes of one thing (a group of bridges, a tunnel, a flight of steps): replaced as a whole when it is solved again. */
export interface ShapeGroup {
  /** stable for the same thing: `b:` bridge group, `t:` tunnel, `s:` steps, `g:` the streets of a cell */
  id: string;
  /** a hash of the shapes: the same id with another sig has to be shaped again */
  sig: string;
  /** [lng, lat] the shapes' metres are measured from */
  anchor: [number, number];
  shapes: TerrainShape[];
  /** levelled places */
  areas?: AreaShape[];
  /** [west, south, east, north] of everything the shapes can change */
  box: [number, number, number, number];
}

/** What the base offers an extension to shape the terrain (`map/dem-shaping.ts`). */
export interface TerrainShaping {
  /** While at least one claim is held, the elevation tiles of the map are shaped (z 14 and up); returns the function that gives the claim back (once). */
  claim(): () => void;
  /** The places whose shapes are being solved: a tile there waits a moment (about 150 ms) for them before it is delivered unshaped. null: nothing is pending. */
  expect(boxes: readonly (readonly [number, number, number, number])[] | null): void;
  /** The shapes of a finished build: each group replaces the one with the same id; tiles already delivered that they touch are asked for again. */
  set(groups: readonly ShapeGroup[]): void;
}

/** What the base gives an extension. */
export interface ExtensionHost {
  /** The MapLibre map (the extension adds its custom layer to it). */
  readonly map: MlMap;
  /** Adds a custom layer in the slot of the layer stack, same as base layers do. */
  addCustomLayer(layer: CustomLayerInterface, slot: 'points' | 'labels' | 'top'): void;
  removeLayer(id: string): void;
  /** Moves a custom layer of the extension: `belowData` puts it just above the raster slot (data layers draw over it), else on top of the points slot. */
  placeLayer(id: string, where: 'below-data' | 'points'): void;
  /** 'globe' | 'mercator' */
  readonly projection: ReadonlySignal<'globe' | 'mercator'>;
  readonly tracks: TracksChannel;
  /** Channel for ships (layer `schiffe`). */
  readonly ships: TracksChannel<ShipSample>;
  /** Channel for power towers and overhead lines (layer `stromnetz`). */
  readonly power: TracksChannel<PowerGridSample>;
  /** Channel for single trees (layer `baeume`). */
  readonly trees: TracksChannel<TreeSample>;
  /** Channel for weather balloons (layer `wetterballons`). */
  readonly balloons: TracksChannel<BalloonSample>;
  /** Channel for single wind turbines (layer `kraftwerke`). */
  readonly windTurbines: TracksChannel<WindTurbineSample>;
  /** Channel for building footprints with their roof and height tags (`features/buildings3d/roofs-source.ts`, no layer). */
  readonly buildings: TracksChannel<BuildingSample>;
  /** Channel for bridges (`features/bruecken3d/source.ts`, no layer). */
  readonly bridges: TracksChannel<BridgeSample>;
  /** Channel for the streets of the view (layer `strassenmarkierungen`, one sample): while the extension presents them, the flat roads step aside. */
  readonly roads: TracksChannel<RoadNetSample>;
  /** Shapes the elevation tiles the map draws (ramps, bridge ends, tunnel cuttings, steps); the tiles `elevationTiles` names stay raw. */
  readonly terrainShaping: TerrainShaping;
  /** Gives the base the lines of the decks to draw with MapLibre (heights as a profile); null takes them back (the flat bridges come back at once). */
  readonly deckLines: { set(lines: DeckLines | null): void };
  /** The elevation tiles (Terrarium, 512 px, `{base}/{z}/{x}/{y}.webp`) the terrain is drawn from: a part that stands things on the ground reads them itself. */
  readonly elevationTiles: string;
  /** Channel for 3D landmark models (`features/landmarks/source.ts`, no layer: they are always drawn, in front of OSM buildings). */
  readonly landmarks: TracksChannel<LandmarkSample>;
  /** Replay mode: rewatching a past event as a 3D animation. */
  readonly replay: ReplayChannel;
  /** Channel for streamed 3D city models (`features/buildings3d/tiles-source.ts`). */
  readonly tilesets: TracksChannel<TilesetSample>;
  /** Tells the base what the tilesets do: loading, errors. */
  reportTilesets(state: TilesetsState): void;
  /**
   * The extension steers the camera's tilt and bearing itself (a follow camera): the base's tilt and north limits stand
   * back until the returned function is called. Called with `ease`, the camera eases once back onto the limits (and to
   * that centre elevation); called without, it only lets go and the base's own rebound brings it back.
   */
  holdCamera(): (ease?: { elevation: number }) => void;
  /** Share of their real height that buildings have at the camera's tilt now (the 2.5D buildings use it too): 0.1 from above, 1 when tilted. */
  buildingHeightFactor(): number;
  /** True while the basemap is a dark one: models light their windows, lamps and signs then. */
  readonly mapDark: ReadonlySignal<boolean>;
  /** The colours of roads at street scale on a dark and on a light map (`render/roadcolours.ts`): a bridge deck has the asphalt of the road it carries. */
  readonly roadColours: Readonly<Record<'dark' | 'light', RoadColours>>;
  /** True while map place labels are on (basemap POIs or the "Orte und Läden" layer): the landmark badges follow it. */
  readonly landmarkLabels: ReadonlySignal<boolean>;
  /** MapLibre filter expression (tier <= limit at the current zoom and tilt): a landmark badge with `tier` 1 (biggest) .. 5 (smallest) shows when it holds. Same staggering as the places. */
  readonly landmarkTierLimit: ReadonlySignal<unknown>;
  /** True when the user wants less motion (setting or OS). */
  reducedMotion(): boolean;
  /**
   * Following, in sync with the URL. `wanted`: what the URL asks to follow (a new object each time it is applied; null: nothing,
   * which ends a follow). The extension starts it as soon as the object is in the data and reports what it follows with `report`.
   */
  readonly follow: { readonly wanted: ReadonlySignal<FollowRef | null>; report(ref: FollowRef | null): void };
}

export interface OrbisExtension {
  readonly id: string;
  /** Starts the extension; returns the function that stops it and removes everything it added. */
  start(host: ExtensionHost): () => void;
}
