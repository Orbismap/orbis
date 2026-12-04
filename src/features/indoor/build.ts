// The indoor plan of one place from its OSM objects, and what of it is drawn while one level is shown. Pure: GeoJSON in, GeoJSON out.
import type { Feature, FeatureCollection, LineString, MultiPolygon, Point, Polygon, Position } from 'geojson';
import { bboxCenter, bboxOf, type BBox, type LngLat } from '../../core/geo';
import { inFootprint, ofmId, type LandmarkMask } from '../../data/landmarks';
import { encodeProfile } from '../../ext/profile-codec';
import { localFrame, type XY } from '../../render/roadgeom';
import { flatSteps, stairwell, upFlight, type Block, type StairTint } from './flights';
import { FIXTURE_ICONS, FIXTURE_NAMES, fixtureIcon, fixtureOf, placeOf, roomNameOf, trackLabels, type Fixture, type FixtureKind, type Place, type RoomName } from './labels';
import { levelNames, type LevelNames } from './levelnames';
import { featureLevels, levelName, onShownLevel, parseLevels } from './levels';
import {
  BADGE_MERGE_M, HINT_MERGE_M, BED_TOP_M, CAR_GAP_M, CAR_M, COLUMN_M, CORRIDOR_M, DOOR_M, DOOR_MAX_M, DOOR_MIN_M, EDGE_TOP_M, EDGE_WIDTH_M, ELEVATOR_M, ELEVATOR_SIDE_M, FLOOR_M, FOCUS_REACH_M, VENUE_MIN_AREAS,
  GAUGE_M, LEVEL_M, PLATFORM_M, RAIL_WIDTH_M, ROOM_M, SHAFT_M, TRACK_BED_M, TRACK_FLOOR_M, TRACK_TOP_M, WALL_INNER_M, WALL_M, WALL_OUTER_M,
} from './measures';
import { areaUse, isColumn, isDoor, isElevator, outlines, readObjects, type OsmObject, type Use } from './osm';
import { flightShape, flightView, parseFlight, path, stairWidth, type Flight, type FlightShape } from './stairs';
import { edgeRect, offsetRing, type Poly } from './geometry';
import { buildStorey, type Storey } from './storeys';
import { edgeLevel, isPlatformEdge, readTracks, type PlatformEdge, type Track } from './tracks';
import { venueOf, venuesOf, type Venue } from './venue';
import { buildWalls, type Door, type WallSource } from './walls';

export type Tint = Use | 'floor' | 'wall' | 'column' | 'shaft' | 'elevator' | 'bed' | 'track' | 'edge' | StairTint;
export interface BlockProps { tint: Tint; base: number; height: number }
export interface RailProps { elevation: string }
/** `kind` picks the layer; a `place` and a `fixture` carry what their card says */
export interface LabelProps {
  kind: 'place' | 'fixture' | 'room' | 'platform' | 'hint';
  text: string;
  icon?: string;
  sort?: number;
  title?: string;
  type?: string;
  color?: string;
  osm?: string;
  level?: number;
}
export interface IndoorScene {
  /** floors, areas, walls, elevators */
  solid: FeatureCollection<Polygon | MultiPolygon, BlockProps>;
  /** flights and stairwells; `rail` blocks are the handrails of a map without terrain */
  stairs: FeatureCollection<Polygon, BlockProps>;
  /** handrails as lines with a height profile (drawn by the map only over terrain) */
  rails: FeatureCollection<LineString, RailProps>;
  /** badges, names, track numbers and where an opening leads */
  labels: FeatureCollection<Point, LabelProps>;
}

type Rings = MultiPolygon['coordinates'];
interface Area { key: string; area: Rings; levels: number[]; use: Use }
interface Elevator { area: Rings; levels: number[]; at?: LngLat }
interface Building { area: Rings; id: number | undefined; floors: number[]; rooms: number }
interface Stair {
  id: number;
  /** the way in local metres */
  way: XY[];
  levels: number[];
  width: number;
  flight: Flight | null;
  shape?: FlightShape;
}
export interface IndoorStats {
  areas: number;
  buildings: number;
  doors: number;
  doorsCutting: number;
  /** wall edges over all levels, before they are merged */
  walls: number;
  stairWays: number;
  flights: number;
  /** ways of steps without a usable slope: always flat */
  flatWays: number;
  /** treads and landings of all flights */
  treads: number;
  columns: number;
  tracks: number;
  platformEdges: number;
  places: number;
  fixtures: number;
}
export interface IndoorModel {
  /** the levels to pick from, ascending */
  levels: number[];
  defaultLevel: number;
  center: LngLat;
  bounds: BBox;
  frame: ReturnType<typeof localFrame>;
  venue: Venue;
  areas: Area[];
  elevators: Elevator[];
  buildings: Building[];
  wallSources: WallSource[];
  doors: Door[];
  /** the merged floor and walls of the levels asked for so far */
  storeys: Map<number, Storey>;
  stairs: Stair[];
  columns: { area: Rings; levels: number[] }[];
  tracks: Track[];
  /** where a track leaves its level's floor: the edge wall is open there */
  mouths: { at: XY; level: number }[];
  edges: PlatformEdge[];
  /** how the levels are called on site */
  names: Map<number, LevelNames>;
  places: Place[];
  fixtures: Fixture[];
  rooms: RoomName[];
  /** what is cut out of the basemap's buildings */
  cut: LandmarkMask;
  stats: IndoorStats;
}

const closed = (ring: Position[]) => {
  const a = ring[0], b = ring[ring.length - 1];
  return !a || !b || (a[0] === b[0] && a[1] === b[1]) ? ring : [...ring, a];
};
const centre = (area: Rings): LngLat => {
  const ring = area[0]![0]!.slice(0, -1);
  return [ring.reduce((n, p) => n + p[0]!, 0) / ring.length, ring.reduce((n, p) => n + p[1]!, 0) / ring.length];
};
const within = (p: Position, area: Rings) => inFootprint(p[0]!, p[1]!, area as LandmarkMask['footprints'][number]['geometry']);
const doorWidth = (value: unknown) => {
  const w = Number.parseFloat(String(value ?? ''));
  return w > 0 ? Math.max(DOOR_MIN_M, Math.min(DOOR_MAX_M, w)) : DOOR_M;
};

/** the buildings (roofs aside) that hold rooms of their own */
function buildingsOf(objects: readonly OsmObject[], areas: readonly Area[]): { object: OsmObject; building: Building }[] {
  const rooms = areas.filter((a) => a.use !== 'platform').map((a) => ({ at: centre(a.area), top: a.levels[a.levels.length - 1]! }));
  const out: { object: OsmObject; building: Building }[] = [];
  for (const o of objects) {
    if (!o.area || !o.tags.building || o.tags.building === 'roof') continue;
    const inside = rooms.filter((r) => within(r.at, o.area!));
    if (!inside.length) continue;
    const top = Math.floor(Math.max(...inside.map((r) => r.top)));
    out.push({ object: o, building: { area: o.area, id: ofmId(o), rooms: inside.length, floors: Array.from({ length: Math.max(0, top + 1) }, (_, i) => i) } });
  }
  return out;
}

/** the roofs over the venue's areas or buildings: they are cut out of the basemap with its buildings */
function roofsOver(objects: readonly OsmObject[], areas: readonly Area[], buildings: readonly Building[]): OsmObject[] {
  return objects.filter((o) => o.area && o.tags.building === 'roof'
    && (areas.some((a) => within(centre(a.area), o.area!)) || o.area[0]![0]!.some((p) => buildings.some((b) => within(p, b.area)))));
}

const squareAt = ([x, y]: XY, side: number): XY[] => {
  const h = side / 2;
  return [[x - h, y - h], [x + h, y - h], [x + h, y + h], [x - h, y + h], [x - h, y - h]];
};
/** the outline of a column: as mapped (an area or a closed way), a small square for a node */
function columnArea(o: OsmObject): Rings {
  if (o.area) return o.area;
  if (o.line && o.line.length > 3) return [[closed(o.line)]];
  if (!o.point) return [];
  const [lng, lat] = o.point as LngLat, here = localFrame(lng, lat);
  return [[squareAt([0, 0], COLUMN_M).map(here.from)]];
}

const apart = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function cutMask(objects: readonly OsmObject[]): LandmarkMask {
  const footprints = objects.map((o) => ({ geometry: o.area as LandmarkMask['footprints'][number]['geometry'], ids: [ofmId(o)].filter((v): v is number => v !== undefined) }));
  return { ids: new Set(footprints.flatMap((f) => f.ids)), footprints, boxes: objects.map((o) => bboxOf(o.area!.flat(2))!) };
}

const keyOf = (o: OsmObject) => `${o.type}/${o.id}`;
const mostRooms = <T extends { building: Building }>(list: readonly T[]) => list.reduce<T | undefined>((best, c) => (best && best.building.rooms >= c.building.rooms ? best : c), undefined);

/** the indoor areas, elevators and buildings among the objects */
function survey(objects: readonly OsmObject[]) {
  const all: Area[] = [], lifts: Elevator[] = [];
  for (const o of objects) {
    const levels = featureLevels(o.tags);
    if (!levels.length) continue;
    if (isElevator(o.tags)) {
      if (o.area) lifts.push({ area: o.area, levels });
      else if (o.point) lifts.push({ area: [], levels, at: o.point as LngLat });
      continue;
    }
    const use = o.area && areaUse(o.tags);
    if (use) all.push({ key: keyOf(o), area: o.area!, levels, use });
  }
  return { all, lifts, candidates: buildingsOf(objects, all) };
}

/** what holds a venue together: the buildings with rooms, then the areas, in local metres */
function shapesOf({ all, candidates }: ReturnType<typeof survey>, frame: ReturnType<typeof localFrame>) {
  const local = (rings: Position[][]) => rings.map((r) => r.map(frame.to));
  return [...candidates.map((c) => local(c.building.area.flat())), ...all.map((a) => local(a.area.flat()))];
}

export interface FocusedVenue {
  /** the object that names it (its building with the most rooms): `buildIndoor` builds the venue from it */
  seed: string;
  /** shapes that belong to it: a change means there is more (or less) of it than before */
  size: number;
  bounds: BBox;
}

/** The venue at a place: the nearest group of at least `VENUE_MIN_AREAS` areas within reach of it. */
export function focusVenue(collection: FeatureCollection, at: LngLat, reach = FOCUS_REACH_M): FocusedVenue | null {
  const found = survey(readObjects(collection));
  const frame = localFrame(at[0], at[1]);
  const first = found.candidates.length;
  let best: { venue: Venue; d: number } | undefined;
  for (const venue of venuesOf(shapesOf(found, frame))) {
    if ([...venue.members].filter((i) => i >= first).length < VENUE_MIN_AREAS) continue;
    const d = venue.distance(frame.to(at));
    if (d <= reach && (!best || d < best.d || (d === best.d && venue.members.size > best.venue.members.size))) best = { venue, d };
  }
  if (!best) return null;
  const members = [...best.venue.members];
  const main = mostRooms(members.filter((i) => i < first).map((i) => found.candidates[i]!));
  const seed = main ? keyOf(main.object) : members.map((i) => found.all[i - first]!.key).sort()[0]!;
  const [x0, y0, x1, y1] = best.venue.box;
  const [w, s] = frame.from([x0, y0]), [e, n] = frame.from([x1, y1]);
  return { seed, size: members.length, bounds: [w!, s!, e!, n!] };
}

/** The plan of the venue `seed` names (see `focusVenue`); without one, of the venue round the building with the most rooms. */
export function buildIndoor(collection: FeatureCollection, seed?: string): IndoorModel {
  const objects = readObjects(collection);
  const found = survey(objects);
  const { all, lifts, candidates } = found;
  // the building with the most rooms is the place itself; only what hangs together with it is the venue
  const main = seed ? candidates.find((c) => keyOf(c.object) === seed) : mostRooms(candidates);
  const seedArea = seed && !main ? all.findIndex((a) => a.key === seed) : -1;
  const origin = bboxCenter(bboxOf((main ? main.building.area : seedArea >= 0 ? all[seedArea]!.area : all.flatMap((a) => a.area)).flat(2)) ?? [0, 0, 0, 0]);
  const frame = localFrame(origin[0], origin[1]);
  const local = (rings: Position[][]) => rings.map((r) => r.map(frame.to));
  const venue = venueOf(shapesOf(found, frame), main ? candidates.indexOf(main) : candidates.length + Math.max(0, seedArea));
  const areas = all.filter((_, i) => venue.members.has(candidates.length + i));
  const own = candidates.filter((_, i) => venue.members.has(i));
  const buildings = own.map((c) => c.building);
  const cut = [...own.map((c) => c.object), ...roofsOver(objects, areas, buildings)];
  const elevators = lifts.filter((e) => venue.reaches(e.at ? [[frame.to(e.at)]] : local(e.area.flat())));
  const [w, so] = frame.from([venue.box[0], venue.box[1]]), [ea, n] = frame.from([venue.box[2], venue.box[3]]);
  const bounds: BBox = Number.isFinite(venue.box[0]) ? [w!, so!, ea!, n!] : [0, 0, 0, 0];
  const center = origin;

  const sources: WallSource[] = [];
  for (const o of objects) {
    if (o.tags.indoor !== 'room' && o.tags.indoor !== 'wall') continue;
    if (isElevator(o.tags)) continue;
    const levels = featureLevels(o.tags);
    if (!levels.length) continue;
    const lines = o.tags.indoor === 'wall' ? outlines(o) : (o.area ?? []).flat();
    for (const line of lines.map((l) => l.map(frame.to))) {
      if (venue.reaches([line])) sources.push({ points: line, levels, thickness: WALL_INNER_M, outline: false });
    }
  }
  const doors: Door[] = objects.filter((o) => isDoor(o) && venue.reaches([[frame.to(o.point!)]])).map((o) => ({ at: frame.to(o.point!), width: doorWidth(o.tags.width), levels: featureLevels(o.tags) }));
  // the building's own edge is only counted here; each level takes its walls from the edge of its merged floor
  const outlineSources = buildings.flatMap((b) => b.area.flat().map((ring) => ({ points: closed(ring).map(frame.to), levels: b.floors, thickness: WALL_OUTER_M, outline: true })));
  const counted = buildWalls([...outlineSources, ...sources], doors);

  const stairs: Stair[] = [];
  for (const o of objects) {
    if (o.tags.highway !== 'steps' || !o.line || o.line.length < 2) continue;
    const way = o.line.map(frame.to);
    if (!venue.reaches([way])) continue;
    const flight = parseFlight(o.tags, way);
    const levels = parseLevels(o.tags.level);
    // steps without a level tag are on the ground floor
    stairs.push({ id: o.id, way, levels: levels.length ? levels : [0], width: stairWidth(o.tags), flight, ...(flight ? { shape: flightShape(flight) } : {}) });
  }

  const count = new Map<number, number>();
  for (const a of areas) for (const l of new Set(a.levels.map(Math.floor))) count.set(l || 0, (count.get(l || 0) ?? 0) + 1);
  // a column that names no level stands on the ground floor
  const columnObjects = objects.filter((o) => isColumn(o.tags) && venue.reaches(local(columnArea(o).flat())) && columnArea(o).length > 0);
  const columns = columnObjects.map((o) => { const l = featureLevels(o.tags); return { area: columnArea(o), levels: l.length ? l : [0] }; });
  const areaPoints = (level: number) => areas.filter((a) => a.levels.includes(level)).flatMap((a) => a.area.flat(2).map(frame.to));
  const { tracks, mouths } = readTracks(objects, frame.to, areaPoints);
  const platforms = areas.filter((a) => a.use === 'platform').flatMap((a) => a.levels.map((level) => ({ rings: local(a.area.flat()), level })));
  const edges: PlatformEdge[] = [];
  for (const o of objects) {
    if (!isPlatformEdge(o)) continue;
    const line = o.line!.map(frame.to);
    if (!venue.reaches([line])) continue;
    const tagged = parseLevels(o.tags.level)[0];
    const level = tagged ?? edgeLevel(line, platforms, tracks);
    if (level !== null) edges.push({ line, level, ref: String(o.tags.ref ?? '') });
  }

  const reached = (o: OsmObject) => venue.reaches(o.point ? [[frame.to(o.point)]] : outlines(o).map((l) => l.map(frame.to)));
  const places: Place[] = [], fixtures: Fixture[] = [], rooms: RoomName[] = [];
  for (const o of objects) {
    const place = placeOf(o), fixture = fixtureOf(o), room = place ? null : roomNameOf(o);
    const at = place?.at ?? fixture?.at ?? room?.at;
    if (!at || !venue.reaches([[frame.to(at)]])) continue;
    // a place mapped as a node and as its room is one
    if (place && !places.some((p) => p.name === place.name && p.type === place.type && apart(frame.to(p.at), frame.to(at)) < BADGE_MERGE_M * 3)) places.push(place);
    if (fixture) fixtures.push(fixture);
    if (room) rooms.push(room);
  }

  const levels = [...count.keys()].sort((a, b) => a - b);
  const defaultLevel = count.has(0) || !levels.length ? 0 : levels.reduce((best, l) => (count.get(l)! > count.get(best)! ? l : best));

  return {
    levels, defaultLevel, center, bounds, frame, venue, areas, elevators, buildings, wallSources: sources, doors, storeys: new Map(), stairs,
    columns, tracks, mouths, edges, names: levelNames(objects.filter((o) => reached(o)), levels, edges), places, fixtures, rooms,
    cut: cutMask([...cut, ...columnObjects.filter((o) => o.area && o.tags.building)]),
    stats: {
      areas: areas.length,
      buildings: buildings.length,
      doors: doors.length,
      doorsCutting: counted.doorsUsed.size,
      walls: [...counted.byLevel.values()].reduce((n, l) => n + l.full.length, 0),
      stairWays: stairs.length,
      flights: stairs.filter((s) => s.flight).length,
      flatWays: stairs.filter((s) => !s.flight).length,
      treads: stairs.reduce((n, s) => n + (s.shape?.treads.length ?? 0), 0),
      columns: columns.length,
      tracks: tracks.length,
      platformEdges: edges.length,
      places: places.length,
      fixtures: fixtures.length,
    },
  };
}

/** The merged floor and walls of a level, built once. */
export function storeyOf(model: IndoorModel, level: number): Storey {
  let storey = model.storeys.get(level);
  if (storey) return storey;
  const local = (area: Rings): Poly[] => area.map((poly) => poly.map((ring) => ring.map(model.frame.to)));
  const on = <T extends { levels: readonly number[] }>(list: readonly T[]) => list.filter((x) => x.levels.includes(level));
  storey = buildStorey({
    level,
    areas: [...on(model.areas), ...on(model.elevators)].flatMap((a) => local(a.area)),
    buildings: model.buildings.filter((b) => b.floors.includes(level)).flatMap((b) => local(b.area)),
    beds: model.tracks.filter((t) => t.level === level).map((t) => [strip(t.line, TRACK_FLOOR_M)]),
    walls: on(model.wallSources),
    doors: [...model.doors, ...model.mouths.filter((m) => m.level === level).map((m) => ({ at: m.at, width: TRACK_FLOOR_M + 0.6, levels: [level] }))],
  });
  model.storeys.set(level, storey);
  return storey;
}

/** every level (half levels included) with something on it */
/** a line as a polygon ring of the given width */
const strip = (line: readonly XY[], width: number, offset = 0): XY[] => {
  const p = path(line, width);
  return p.strip(0, p.length, offset + width / 2, offset - width / 2);
};

const storeyLevels = (model: IndoorModel) => [...new Set([...model.areas, ...model.wallSources, ...model.buildings.map((b) => ({ levels: b.floors }))].flatMap((x) => x.levels))];

const AREA_TOP: Record<Use, number> = { corridor: CORRIDOR_M, platform: PLATFORM_M, room: ROOM_M, shop: ROOM_M, food: ROOM_M, health: ROOM_M, toilets: ROOM_M, service: ROOM_M };

const collection = <G extends Polygon | MultiPolygon | LineString | Point, P>(features: Feature<G, P>[]): FeatureCollection<G, P> => ({ type: 'FeatureCollection', features });

/** What is drawn while level `shown` lies on the ground: that level and the half levels above it, raised by their share of a storey. */
export function sceneAt(model: IndoorModel, shown: number): IndoorScene {
  const solid: Feature<Polygon | MultiPolygon, BlockProps>[] = [], stairs: Feature<Polygon, BlockProps>[] = [], rails: Feature<LineString, RailProps>[] = [];
  const labels: Feature<Point, LabelProps>[] = [];
  const label = (at: LngLat, properties: LabelProps) => labels.push({ type: 'Feature', geometry: { type: 'Point', coordinates: at }, properties });
  const badged: { kind: FixtureKind; at: XY }[] = [];
  const hinted: { text: string; at: XY }[] = [];
  const hint = (at: XY, text: string) => {
    if (hinted.some((h) => h.text === text && apart(h.at, at) < HINT_MERGE_M)) return;
    hinted.push({ text, at });
    label(model.frame.from(at), { kind: 'hint', text });
  };
  const badge = (kind: FixtureKind, at: LngLat, level: number, osm: string, name = '') => {
    const here = model.frame.to(at);
    if (badged.some((b) => b.kind === kind && apart(b.at, here) < BADGE_MERGE_M)) return;
    badged.push({ kind, at: here });
    label(at, { kind: 'fixture', text: '', icon: fixtureIcon(kind), title: name || FIXTURE_NAMES[kind], type: FIXTURE_NAMES[kind], color: FIXTURE_ICONS.find((i) => i.id === fixtureIcon(kind))!.color, osm, level });
  };
  const lift = (level: number) => (level - shown) * LEVEL_M;
  const block = (area: Rings, tint: Tint, base: number, height: number) => solid.push({ type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: area }, properties: { tint, base, height } });
  const ring = (points: readonly XY[]): Polygon => ({ type: 'Polygon', coordinates: [points.map(model.frame.from)] });
  const stair = (points: readonly XY[], tint: Tint, base: number, height: number) => stairs.push({ type: 'Feature', geometry: ring(points), properties: { tint, base, height } });

  for (const a of model.areas) {
    for (const level of a.levels) if (onShownLevel(level, shown)) block(a.area, a.use, lift(level), lift(level) + AREA_TOP[a.use]);
  }
  for (const level of storeyLevels(model)) {
    if (!onShownLevel(level, shown)) continue;
    const storey = storeyOf(model, level);
    const merged = (polys: readonly Poly[], tint: Tint, height: number) => {
      for (const poly of polys) solid.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: poly.map((r) => r.map(model.frame.from)) }, properties: { tint, base: lift(level), height: lift(level) + height } });
    };
    merged(storey.floor, 'floor', FLOOR_M);
    merged(storey.walls, 'wall', WALL_M);
  }
  const local = (points: readonly XY[], tint: Tint, base: number, height: number) => solid.push({ type: 'Feature', geometry: ring(points), properties: { tint, base, height } });
  // a shaft: a thin frame round the car
  const shaft = (outline: readonly XY[], level: number) => {
    const base = lift(level);
    for (let i = 1; i < outline.length; i++) {
      const a = outline[i - 1]!, b = outline[i]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l > 0.05) local(edgeRect(a, [(b[0] - a[0]) / l, (b[1] - a[1]) / l], 0, l, SHAFT_M / 2), 'shaft', base, base + ELEVATOR_M);
    }
    local(offsetRing(outline, -CAR_GAP_M), 'elevator', base, base + CAR_M);
  };
  for (const e of model.elevators) {
    for (const level of e.levels) {
      if (!onShownLevel(level, shown)) continue;
      if (!e.at) { for (const poly of e.area) shaft(poly[0]!.map(model.frame.to), level); continue; }
      // a node: a square of its own, unless the shaft is mapped as an area there
      if (model.elevators.some((o) => !o.at && o.levels.includes(level) && within(e.at!, o.area))) continue;
      shaft(squareAt(model.frame.to(e.at), ELEVATOR_SIDE_M), level);
    }
  }
  for (const c of model.columns) for (const level of c.levels) if (onShownLevel(level, shown)) block(c.area, 'column', lift(level), lift(level) + WALL_M);
  for (const t of model.tracks) {
    if (!onShownLevel(t.level, shown)) continue;
    const base = lift(t.level);
    local(strip(t.line, TRACK_BED_M), 'bed', base, base + BED_TOP_M);
    for (const side of [1, -1]) local(strip(t.line, RAIL_WIDTH_M, (side * GAUGE_M) / 2), 'track', base, base + TRACK_TOP_M);
  }
  for (const e of model.edges) if (onShownLevel(e.level, shown)) local(strip(e.line, EDGE_WIDTH_M), 'edge', lift(e.level), lift(e.level) + EDGE_TOP_M);

  const draw = (blocks: readonly Block[]) => { for (const b of blocks) stair(b.ring, b.tint, b.base, b.height); };
  for (const s of model.stairs) {
    const f = s.flight, shape = s.shape;
    const lo = s.levels[0]!, hi = s.levels[s.levels.length - 1]!;
    if (!f || !shape) {
      if (s.levels.some((l) => onShownLevel(l, shown)) || (lo < shown && hi > shown)) draw(flatSteps(s.way, s.width, 0));
      continue;
    }
    const view = flightView(f, shown);
    if (view === 'down') {
      const well = stairwell(f.line, f.width, 0);
      draw(well.blocks);
      hint(well.middle, `nach ${levelName(f.lo)}`);
      badge(f.escalator ? 'escalator' : 'stairs', model.frame.from(f.line[f.line.length - 1]!), shown, `way/${s.id}`);
    }
    if (view !== 'up') continue;
    badge(f.escalator ? 'escalator' : 'stairs', model.frame.from(f.line[0]!), f.lo, `way/${s.id}`);
    const up = upFlight(f, shape, lift(f.lo) + FLOOR_M);
    draw(up.blocks);
    for (const rail of up.handrails) {
      const line = rail.line.map(model.frame.from);
      const elevation = encodeProfile([{ relative: true, points: line.map(([lng, lat], i) => ({ lng, lat, z: rail.z[i]! })) }]);
      rails.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: line }, properties: { elevation } });
    }
  }
  const here = (levels: readonly number[]) => levels.find((l) => onShownLevel(l, shown));
  for (const f of model.fixtures) {
    const level = here(f.levels);
    if (level !== undefined) badge(f.kind, f.at, level, f.osm, f.name);
  }
  for (const p of model.places) {
    const level = here(p.levels);
    if (level !== undefined) label(p.at, { kind: 'place', text: p.name, icon: p.icon, sort: p.sort, title: p.name || p.type, type: p.type, color: p.color, osm: p.osm, level });
  }
  for (const r of model.rooms) if (here(r.levels) !== undefined) label(r.at, { kind: 'room', text: r.name });
  for (const t of trackLabels(model.edges)) if (onShownLevel(t.level, shown)) label(model.frame.from(t.at), { kind: 'platform', text: t.text });
  return { solid: collection(solid), stairs: collection(stairs), rails: collection(rails), labels: collection(labels) };
}
