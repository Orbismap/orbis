// What is written and badged on an indoor plan: places with their names, room names, track numbers, and small badges for what one looks for
// in a station (elevators, escalators, stairs, entrances, toilets). Badges and categories are those of the basemap's places. Pure.
import type { LngLat } from '../../core/geo';
import { POI_OTHER, poiCategoryOf, poiColorOf, poiIconId, poiKind } from '../../map/poi';
import type { PoiIconSpec } from '../../render/poi-icons';
import type { XY } from '../../render/roadgeom';
import { featureLevels } from './levels';
import { PLATFORM_LABEL_EVERY_M } from './measures';
import { isElevator, type OsmObject, type Tags } from './osm';
import type { PlatformEdge } from './tracks';

export type FixtureKind = 'elevator' | 'escalator' | 'stairs' | 'entrance' | 'toilets';
export const FIXTURE_NAMES: Record<FixtureKind, string> = { elevator: 'Aufzug', escalator: 'Rolltreppe', stairs: 'Treppe', entrance: 'Eingang', toilets: 'Toiletten' };

export const fixtureIcon = (kind: FixtureKind) => `indoor-${kind}`;
export const FIXTURE_ICONS: PoiIconSpec[] = ([
  ['elevator', 'elevator', '#007AFF'], ['escalator', 'escalator', '#007AFF'], ['stairs', 'steps', '#5E6DB3'], ['entrance', 'entrance', '#2E9E4F'], ['toilets', 'wc', '#5E6DB3'],
] as const).map(([kind, glyph, color]) => ({ id: fixtureIcon(kind), glyph, color, shape: 'rounded' as const }));

export interface Place {
  at: LngLat;
  levels: number[];
  /** `node/123`: the OSM object */
  osm: string;
  /** empty where the object has no name */
  name: string;
  /** the kind of place, in words */
  type: string;
  icon: string;
  color: string;
  /** lower is more important */
  sort: number;
}
export interface Fixture { at: LngLat; levels: number[]; kind: FixtureKind; osm: string; name: string }
export interface RoomName { at: LngLat; levels: number[]; name: string }

const PLACE_KEYS = ['amenity', 'shop', 'tourism', 'leisure', 'office', 'healthcare', 'craft'] as const;
/** street furniture and what the basemap does not call a place either */
const NO_PLACE = new Set(['bench', 'waste_basket', 'waste_disposal', 'vending_machine', 'clock', 'parking', 'parking_space', 'bicycle_parking', 'shelter', 'toilets', 'smoking_area', 'no']);
const ENTRANCES = new Set(['yes', 'main', 'train_station_entrance', 'subway_entrance']);

const centre = (o: OsmObject): LngLat | null => {
  if (o.point) return o.point as LngLat;
  const ring = o.area?.[0]?.[0]?.slice(0, -1);
  return ring?.length ? [ring.reduce((n, p) => n + p[0]!, 0) / ring.length, ring.reduce((n, p) => n + p[1]!, 0) / ring.length] : null;
};
const nameOf = (t: Tags) => String(t.name ?? '');
const isEntrance = (t: Tags) => ENTRANCES.has(String(t.entrance ?? '')) || t.railway === 'subway_entrance' || t.railway === 'train_station_entrance';

export function placeOf(o: OsmObject): Place | null {
  const levels = featureLevels(o.tags), at = centre(o);
  const key = PLACE_KEYS.find((k) => o.tags[k] !== undefined && !NO_PLACE.has(String(o.tags[k])));
  if (!levels.length || !at || !key) return null;
  const value = String(o.tags[key]);
  const props = { subclass: value, ...(key === 'shop' ? { class: 'shop' } : {}) };
  const category = poiCategoryOf(props);
  const name = nameOf(o.tags);
  if (!category && !name) return null;
  return {
    at, levels, name, osm: `${o.type}/${o.id}`,
    type: category?.label ?? poiKind(props),
    icon: category ? poiIconId(category) : POI_OTHER.icon,
    color: poiColorOf(props),
    // named places first, then by the basemap's importance of the kind
    sort: (name ? 0 : 10) + (category?.tier ?? 5),
  };
}

export function fixtureOf(o: OsmObject): Fixture | null {
  const t = o.tags, at = centre(o);
  if (!at) return null;
  const kind: FixtureKind | null = isElevator(t) ? 'elevator' : t.amenity === 'toilets' || t.room === 'toilets' ? 'toilets' : o.point && isEntrance(t) ? 'entrance' : null;
  if (!kind) return null;
  let levels = featureLevels(t);
  // an entrance that names no level is one of the ground floor
  if (!levels.length) { if (kind !== 'entrance') return null; levels = [0]; }
  return { at, levels, kind, osm: `${o.type}/${o.id}`, name: nameOf(t) };
}

export function roomNameOf(o: OsmObject): RoomName | null {
  const at = centre(o), name = nameOf(o.tags), levels = featureLevels(o.tags);
  return o.area && o.tags.indoor === 'room' && at && name && levels.length ? { at, levels, name } : null;
}

/** where the track numbers stand along the platform edges: one in the middle, long edges one every so often */
export function trackLabels(edges: readonly PlatformEdge[]): { at: XY; level: number; text: string }[] {
  const out: { at: XY; level: number; text: string }[] = [];
  for (const e of edges) {
    if (!e.ref) continue;
    const lengths = e.line.slice(1).map((b, i) => Math.hypot(b[0] - e.line[i]![0], b[1] - e.line[i]![1]));
    const length = lengths.reduce((n, l) => n + l, 0);
    const count = Math.max(1, Math.round(length / PLATFORM_LABEL_EVERY_M));
    for (let k = 0; k < count; k++) {
      let rest = (length * (k + 0.5)) / count, i = 0;
      while (i < lengths.length - 1 && rest > lengths[i]!) rest -= lengths[i++]!;
      const a = e.line[i]!, b = e.line[i + 1]!, t = lengths[i] ? rest / lengths[i]! : 0;
      out.push({ at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], level: e.level, text: `Gleis ${e.ref}` });
    }
  }
  return out;
}
