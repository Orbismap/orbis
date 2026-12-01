// Places (shops, cafés, pharmacies …) from the PMTiles set `orte` (OpenStreetMap, bucket orbis-osm; layer `orte`, zoom 14, built by the data
// repo: collectors/osm-themes.mjs, theme `orte`). Opening hours, contact and address of a place for its page, and the places near a point
// for "in der Nähe". The tile fields: cat category, name, hours (opening_hours), phone, website, addr, brand, wheelchair (yes/limited/no),
// cuisine, kind (value of the main OSM key), osm ('' node, 'w' way, 'r' relation) and id (the OSM number). No e-mail, and no phone for craft/office.
import { PMTiles } from 'pmtiles';
import { haversine } from '../core/geo';
import { osmPmtilesUrl } from './osmfiles';
import { readTilePoints, tilePosition } from './tilePoints';

export interface Ort {
  id: string;
  lng: number;
  lat: number;
  category: string;
  name?: string;
  hours?: string;
  phone?: string;
  website?: string;
  address?: string;
  brand?: string;
  wheelchair?: 'yes' | 'limited' | 'no';
  cuisine?: string;
  kind?: string;
}

const ZOOM = 14;
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

export function toOrt(lng: number, lat: number, p: Record<string, unknown>): Ort | null {
  const category = str(p.cat);
  if (!category || typeof p.id !== 'number') return null;
  const w = str(p.wheelchair);
  return {
    id: `${str(p.osm) ?? 'n'}${p.id}`, lng, lat, category,
    name: str(p.name), hours: str(p.hours), phone: str(p.phone), website: str(p.website), address: str(p.addr), brand: str(p.brand), cuisine: str(p.cuisine), kind: str(p.kind),
    wheelchair: w === 'yes' || w === 'limited' || w === 'no' ? w : undefined,
  };
}

const fold = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const metres = (a: { lng: number; lat: number }, b: { lng: number; lat: number }) => haversine([a.lng, a.lat], [b.lng, b.lat]) * 1000;

/** True when two names are the same place's: equal, or one holds the other ("Aral" / "Aral Tankstelle"). */
export function sameName(a: string, b: string): boolean {
  const x = fold(a), y = fold(b);
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
}

/**
 * The record that a tapped or searched place is. The title is what the user saw: a record counts when its name fits and it lies within
 * 120 m (a building outline's centre can be that far from the pin); with no name to go by, only a record within 15 m counts.
 * The nearest of the fitting ones wins.
 */
export function pickOrt(records: readonly Ort[], title: string | undefined, lng: number, lat: number): Ort | null {
  let best: Ort | null = null;
  let bestD = Infinity;
  for (const r of records) {
    const d = metres(r, { lng, lat });
    const fits = title && r.name ? sameName(title, r.name) && d <= 120 : d <= 15 && !title;
    if (fits && d < bestD) (best = r), (bestD = d);
  }
  return best;
}

let archive: { url: string; pm: PMTiles } | undefined;
async function open(): Promise<PMTiles> {
  const url = await osmPmtilesUrl('orte');
  if (archive?.url !== url) archive = { url, pm: new PMTiles(url) };
  return archive.pm;
}

/** The tiles that can hold a place within about 150 m of the point: its own, and the neighbours when it lies near the edge (a tile is 1.5–2.4 km wide). */
export function tilesNear(lng: number, lat: number): [number, number][] {
  const [fx, fy] = tilePosition(lng, lat, ZOOM);
  const edge = 0.1;
  const dx = fx % 1 < edge ? [-1, 0] : fx % 1 > 1 - edge ? [0, 1] : [0];
  const dy = fy % 1 < edge ? [-1, 0] : fy % 1 > 1 - edge ? [0, 1] : [0];
  const n = 2 ** ZOOM;
  return dx.flatMap((i) => dy.map((j): [number, number] => [Math.floor(fx) + i, Math.floor(fy) + j])).filter(([x, y]) => x >= 0 && y >= 0 && x < n && y < n);
}

/** All places in the tiles around a point. */
export async function orteAround(lng: number, lat: number, signal?: AbortSignal): Promise<Ort[]> {
  const pm = await open();
  const tiles = await Promise.all(tilesNear(lng, lat).map(([x, y]) => readTilePoints(pm, 'orte', ZOOM, x, y, signal)));
  const out: Ort[] = [];
  for (const p of tiles.flat()) {
    const o = toOrt(p.lng, p.lat, p.properties);
    if (o) out.push(o);
  }
  return out;
}

/** The place record of a title and point, or null (no record, not published yet, offline). */
export async function findOrt(title: string | undefined, lng: number, lat: number, signal?: AbortSignal): Promise<Ort | null> {
  try {
    return pickOrt(await orteAround(lng, lat, signal), title, lng, lat);
  } catch {
    return null;
  }
}
