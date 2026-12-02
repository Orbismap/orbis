// The tiles bridges are built from. The map holds only the tiles of its view, and of those some at a coarser zoom than others: a bridge that
// runs out of the view would stop in mid air at the edge of the last tile, and the pieces of different zooms do not fit together. So the bridges
// are read from the zoom-14 tiles (the finest the base map has) that the source loads for itself, the tiles of the view and, for every bridge that
// is cut off at a tile edge, the tile it runs on into, until the bridge is whole (the browser's cache holds the tiles the map loaded already).
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { tileOf, tilePosition } from '../../data/tilePoints';
import { OFM_URL } from '../../data/endpoints';
import type { Box } from '../../map/view-reach';
import type { LngLat } from './chains';

export const TILE_ZOOM = 14;
/** most tiles kept (the view of a tilted camera over a big city is some 9) */
const KEEP_TILES = 40;
/** a failed tile is tried again after this long (ms) */
const RETRY_MS = 15_000;
/** the width of a zoom-14 tile in metres at the equator */
const TILE_M = 40_075_016 / 2 ** TILE_ZOOM;
/** a tile's buffer is 64 of 4096 units: a way cut at the tile reaches that far beyond its edge (m, with a margin) */
const EDGE_M = 60;

export type Feature = { properties?: Record<string, unknown> | null; geometry: { type: string; coordinates: unknown } };

/** what of a tile the bridges need */
export interface TileData {
  /** roads, railways and paths on a bridge or in a tunnel */
  bridges: Feature[];
  /** the ones at ground level */
  ground: Feature[];
  water: Feature[];
  /** rivers, canals, brooks (not those in a culvert) */
  waterway: Feature[];
  /** the outlines of bridges mapped as areas (`man_made=bridge`), those whole in the tile (one cut at its edge is whole in the next) */
  areas?: LngLat[][];
}

const cache = new Map<string, TileData>();
const inflight = new Map<string, Promise<void>>();
const failed = new Map<string, number>();
let template: Promise<string | undefined> | undefined;

export const tileKey = (x: number, y: number) => `${TILE_ZOOM}/${x}/${y}`;

const addressPattern = () => (template ??= fetch(OFM_URL).then(async (r) => (r.ok ? ((await r.json()) as { tiles?: string[] }).tiles?.[0] : undefined)).catch(() => { template = undefined; return undefined; }));

/** The tiles at zoom 14 that cover a box (at most `max`: the middle ones are kept when it would be more). */
export function tilesCovering(box: Box, max = 30): [number, number][] {
  const [x0, y1] = tileOf(box[0], box[1], TILE_ZOOM), [x1, y0] = tileOf(box[2], box[3], TILE_ZOOM);
  const out: [number, number][] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([x, y]);
  if (out.length <= max) return out;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return out.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy)).slice(0, max);
}

/** The data of a tile, once it is loaded. */
export const cachedTile = (x: number, y: number): TileData | undefined => cache.get(tileKey(x, y));

/** Reads the layers of a tile that bridges are built from. */
export function decodeTile(data: Uint8Array, x: number, y: number, z = TILE_ZOOM): TileData {
  const tile = new VectorTile(new PbfReader(data));
  const out: TileData = { bridges: [], ground: [], water: [], waterway: [] };
  const read = (layer: string, into: (f: Feature) => void) => {
    const l = tile.layers[layer];
    for (let i = 0; l && i < l.length; i++) {
      const f = l.feature(i);
      const g = f.toGeoJSON(x, y, z);
      into({ properties: f.properties, geometry: g.geometry as unknown as Feature['geometry'] });
    }
  };
  const [w, n] = tileCorner(x, y, z), [e, s] = tileCorner(x + 1, y + 1, z);
  const inside = (c: number[]) => c[0]! >= w && c[0]! <= e && c[1]! >= s && c[1]! <= n;
  out.areas = [];
  read('transportation', (f) => {
    const b = f.properties?.brunnel;
    if (f.properties?.class === 'bridge') {
      const g = f.geometry;
      const polys = g.type === 'Polygon' ? [g.coordinates as number[][][]] : g.type === 'MultiPolygon' ? (g.coordinates as number[][][][]) : [];
      for (const poly of polys) if (poly[0] && poly[0].length >= 4 && poly[0].every(inside)) out.areas!.push(poly[0].map((c) => [c[0]!, c[1]!] as LngLat));
      return;
    }
    (b === 'bridge' || b === 'tunnel' ? out.bridges : out.ground).push(f);
  });
  read('water', (f) => out.water.push(f));
  read('waterway', (f) => { if (f.properties?.brunnel !== 'tunnel') out.waterway.push(f); });
  return out;
}

/** the north-west corner of a tile [lng, lat] */
function tileCorner(x: number, y: number, z: number): [number, number] {
  const n = 2 ** z;
  return [(x / n) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI];
}

/** Loads a tile (once; a failed one is tried again after a while). Resolves when it is in the cache, or has failed. */
export function loadTile(x: number, y: number): Promise<void> {
  const key = tileKey(x, y);
  if (cache.has(key)) return Promise.resolve();
  const running = inflight.get(key);
  if (running) return running;
  if (Date.now() - (failed.get(key) ?? -Infinity) < RETRY_MS) return Promise.resolve();
  const p = (async () => {
    const pattern = await addressPattern();
    if (!pattern) throw new Error('no tile address');
    const res = await fetch(pattern.replace('{z}', String(TILE_ZOOM)).replace('{x}', String(x)).replace('{y}', String(y)));
    // no tile is an empty tile (open sea)
    const data = res.ok ? decodeTile(new Uint8Array(await res.arrayBuffer()), x, y) : res.status === 404 ? { bridges: [], ground: [], water: [], waterway: [] } : undefined;
    if (!data) throw new Error(`tile ${res.status}`);
    cache.set(key, data);
    if (cache.size > KEEP_TILES) cache.delete(cache.keys().next().value!);
  })().catch(() => { failed.set(key, Date.now()); }).finally(() => { inflight.delete(key); });
  inflight.set(key, p);
  return p;
}

/**
 * The tile a bridge runs on into, for an end that is cut off at a tile edge: `p` is the end, `q` the point before it. Null where the end lies away from
 * every edge (the bridge really ends there).
 */
export function tileBeyond(p: LngLat, q: LngLat): [number, number] | null {
  const [fx, fy] = tilePosition(p[0], p[1], TILE_ZOOM);
  const m = TILE_M * Math.cos((p[1] * Math.PI) / 180);
  const near = Math.min(fx - Math.floor(fx), Math.ceil(fx) - fx, fy - Math.floor(fy), Math.ceil(fy) - fy) * m;
  if (near > EDGE_M) return null;
  const kx = 111_320 * Math.cos((p[1] * Math.PI) / 180), ky = 111_320;
  const dx = (p[0] - q[0]) * kx, dy = (p[1] - q[1]) * ky;
  const l = Math.hypot(dx, dy);
  if (l < 1e-6) return null;
  // 100 m on, in the direction the bridge runs: past the buffer, into the next tile
  const beyond: LngLat = [p[0] + ((dx / l) * 100) / kx, p[1] + ((dy / l) * 100) / ky];
  return tileOf(beyond[0], beyond[1], TILE_ZOOM);
}

/** for tests */
export function forgetTiles() { cache.clear(); inflight.clear(); failed.clear(); }
export function putTile(x: number, y: number, data: TileData) { cache.set(tileKey(x, y), data); }
