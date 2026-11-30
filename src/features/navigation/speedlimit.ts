// Speed limits from OpenStreetMap (`maxspeed`), read through Overpass in tiles of about 1 km and kept. The routing server
// sends none, and the Orbis tile sets carry none. Best effort: with no answer there is no limit sign, never a guessed one.
import { distanceToLine } from '../routes/cameras';

export interface LimitWay { kmh: number; line: [number, number][] }

const TILE = 0.01; // degrees: about 1.1 km by 0.7 km at 50°N
const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://ovp.dresel.systems/api/interpreter', 'https://overpass.openstreetmap.fr/api/interpreter'];
const tiles = new Map<string, Promise<LimitWay[]>>();

/** "50", "50 km/h", "DE:urban" → km/h; anything else (none, signals, mph, ranges) → undefined. */
export function parseMaxspeed(v: string | undefined): number | undefined {
  if (!v) return undefined;
  const t = v.trim().toLowerCase();
  if (t === 'de:urban') return 50;
  if (t === 'de:rural') return 100;
  const m = /^(\d{1,3})(?:\s*km\/h)?$/.exec(t);
  const n = m ? Number(m[1]) : NaN;
  return n >= 5 && n <= 130 ? n : undefined;
}

interface OverpassJson { elements?: { type: string; tags?: Record<string, string>; geometry?: { lat: number; lon: number }[] }[] }

export function parseWays(j: OverpassJson): LimitWay[] {
  const out: LimitWay[] = [];
  for (const e of j.elements ?? []) {
    const kmh = parseMaxspeed(e.tags?.maxspeed);
    if (kmh && e.geometry && e.geometry.length > 1) out.push({ kmh, line: e.geometry.map((g) => [g.lon, g.lat]) });
  }
  return out;
}

async function loadTile(x: number, y: number): Promise<LimitWay[]> {
  const s = y * TILE, w = x * TILE;
  const q = `[out:json][timeout:12];way["highway"]["maxspeed"](${s},${w},${s + TILE},${w + TILE});out tags geom;`;
  for (const server of SERVERS) {
    try {
      const res = await fetch(`${server}?data=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(9000) });
      if (res.ok) return parseWays((await res.json()) as OverpassJson);
    } catch {
      /* the next server */
    }
  }
  throw new Error('no answer');
}

function tile(x: number, y: number): Promise<LimitWay[]> {
  const key = `${x},${y}`;
  let p = tiles.get(key);
  if (!p) {
    p = loadTile(x, y);
    tiles.set(key, p);
    // a failed tile may be asked for again later
    p.catch(() => tiles.delete(key));
  }
  return p;
}

/** The limit of the road at a position, if OpenStreetMap has one within 20 m. */
export async function limitAt(lng: number, lat: number): Promise<number | undefined> {
  const ways = await tile(Math.floor(lng / TILE), Math.floor(lat / TILE)).catch(() => [] as LimitWay[]);
  let best: { kmh: number; d: number } | undefined;
  for (const w of ways) {
    const d = distanceToLine([lng, lat], w.line);
    if (d <= 20 && (!best || d < best.d)) best = { kmh: w.kmh, d };
  }
  return best?.kmh;
}
