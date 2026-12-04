// Reads an `osmium export -a type,id` GeoJSON of one place: which object is what, and in which geometry it is taken. Pure.
import type { Feature, FeatureCollection, Geometry, MultiPolygon, Position } from 'geojson';

export type Tags = Record<string, unknown> & { '@type'?: string; '@id'?: number };
export interface OsmObject {
  type: 'node' | 'way' | 'relation';
  id: number;
  tags: Tags;
  point?: Position;
  /** the way itself */
  line?: Position[];
  /** the area of a closed way or multipolygon */
  area?: MultiPolygon['coordinates'];
}

/** One object per OSM element: the export holds a closed way twice, as a line and as an area. */
export function readObjects(collection: FeatureCollection): OsmObject[] {
  const byKey = new Map<string, OsmObject>();
  for (const f of collection.features as Feature<Geometry, Tags>[]) {
    const tags = f.properties ?? {};
    const type = tags['@type'] as OsmObject['type'], id = Number(tags['@id']);
    let o = byKey.get(`${type}/${id}`);
    if (!o) byKey.set(`${type}/${id}`, (o = { type, id, tags }));
    const g = f.geometry;
    if (g.type === 'Point') o.point = g.coordinates;
    else if (g.type === 'LineString') o.line = g.coordinates;
    else if (g.type === 'Polygon') o.area = [g.coordinates];
    else if (g.type === 'MultiPolygon') o.area = g.coordinates;
  }
  return [...byKey.values()];
}

/** The lines along an object: the way as mapped, or every ring of a multipolygon. */
export const outlines = (o: OsmObject): Position[][] => (o.line ? [o.line] : (o.area ?? []).flat());

/** What an indoor area is used for: its tint. */
export type Use = 'room' | 'corridor' | 'platform' | 'shop' | 'food' | 'health' | 'toilets' | 'service';

const FOOD = new Set(['restaurant', 'fast_food', 'cafe', 'food_court', 'bar', 'pub', 'ice_cream', 'biergarten']);
const SHOPLIKE = new Set(['kiosk', 'marketplace']);
const HEALTH = new Set(['pharmacy', 'clinic', 'doctors', 'dentist', 'hospital', 'first_aid']);

export const isDoor = (o: OsmObject) => !!o.point && !!(o.tags.door || o.tags.entrance);
export const isElevator = (t: Tags) => t.highway === 'elevator' || t['building:part'] === 'elevator' || t.room === 'elevator';
export const isColumn = (t: Tags) => t.indoor === 'column' || t.building === 'column';
export const isPlatform = (t: Tags) => t.public_transport === 'platform' || t.railway === 'platform';

/** The use of an area object; null where it is no indoor area. */
export function areaUse(t: Tags): Use | null {
  if (isElevator(t)) return null;
  const indoor = t.indoor;
  const inside = indoor === 'room' || indoor === 'area' || indoor === 'corridor' || indoor === 'yes';
  const amenity = String(t.amenity ?? ''), room = String(t.room ?? '');
  if (isPlatform(t)) return 'platform';
  const walk = t.area === 'yes' && t.highway === 'footway';
  if (!inside && !walk) return null;
  if (amenity === 'toilets' || room === 'toilets') return 'toilets';
  if (FOOD.has(amenity) || room === 'restaurant') return 'food';
  if (HEALTH.has(amenity) || t.healthcare || t.shop === 'chemist') return 'health';
  if (t.shop || room === 'shop' || SHOPLIKE.has(amenity)) return 'shop';
  if (indoor === 'room') return 'room';
  if (amenity) return 'service';
  return 'corridor';
}
