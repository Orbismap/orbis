// The ground the bridges stand on, read from elevation tiles of its own. MapLibre's `queryTerrainElevation` answers from whatever tile the
// terrain has loaded at that moment, and which zoom that is depends on the camera (tilt, distance, rotation): turning around a bridge changed
// the ground under it, and with it the height, the piers and the ramps. Here every place is read from the tile of ONE fixed zoom (or, where that
// does not exist, from the same coarser parent every time), so the same bridge gets the same ground whatever the camera does, and a build
// waits until all the tiles it needs are there instead of taking 0 for the missing ones.

/** the zoom the ground is read at: about 3 m per pixel in central Europe (an embankment is still there), a tile some 1.7 km across */
export const GROUND_ZOOM = 14;
const SIZE = 512;
/** tiles kept in memory beyond those the last build needed (1 MB each) */
const SPARE_TILES = 24;

export type TileXY = readonly [x: number, y: number];

/** A decoded elevation tile (m, Terrarium encoding); `z` is the zoom the pixels belong to, which is coarser than asked for where the tile did not exist. */
export interface ElevationTile { z: number; x: number; y: number; px: Float32Array }
/** Reads the tile z/x/y, or null where there is none; throws where it could not be read now (offline, server error): that is asked again later. */
export type TileReader = (z: number, x: number, y: number) => Promise<ElevationTile | null>;

/** Terrarium: metres from the three colour channels */
export const terrarium = (r: number, g: number, b: number): number => r * 256 + g + b / 256 - 32768;

/** fractional tile coordinates of a place at zoom z */
export function worldTile(lng: number, lat: number, z: number): [number, number] {
  const n = 2 ** z;
  const s = Math.sin((Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180);
  return [((lng + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
}

/** the tiles at zoom z that cover a box [west, south, east, north] */
export function tilesOfBox(box: readonly [number, number, number, number], z = GROUND_ZOOM): TileXY[] {
  const [x0, y1] = worldTile(box[0], box[1], z), [x1, y0] = worldTile(box[2], box[3], z);
  const out: TileXY[] = [];
  for (let x = Math.floor(x0); x <= Math.floor(x1); x++) for (let y = Math.floor(y0); y <= Math.floor(y1); y++) out.push([x, y]);
  return out;
}

/** The height at fractional pixel coordinates of a tile, bilinear; the edge pixels are held beyond the tile. */
export function sampleTile(t: ElevationTile, u: number, v: number): number {
  const fx = Math.min(SIZE - 1, Math.max(0, u * SIZE - 0.5)), fy = Math.min(SIZE - 1, Math.max(0, v * SIZE - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const x1 = Math.min(SIZE - 1, x0 + 1), y1 = Math.min(SIZE - 1, y0 + 1);
  const tx = fx - x0, ty = fy - y0;
  const p = t.px;
  const a = p[y0 * SIZE + x0]! * (1 - tx) + p[y0 * SIZE + x1]! * tx;
  const b = p[y1 * SIZE + x0]! * (1 - tx) + p[y1 * SIZE + x1]! * tx;
  return a * (1 - ty) + b * ty;
}

/** A tile read from the web (Mapterhorn, Terrarium, 512 px), as pixels; null where the server has none (404). */
export function webReader(base: string): TileReader {
  return async (z, x, y) => {
    const r = await fetch(`${base}/${z}/${x}/${y}.webp`);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`elevation tile ${z}/${x}/${y}: ${r.status}`);
    const bmp = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    // drawn at 512 px whatever the file's size, so that the pixels are where sampleTile looks
    const canvas = new OffscreenCanvas(SIZE, SIZE);
    const cx = canvas.getContext('2d', { willReadFrequently: true })!;
    cx.imageSmoothingEnabled = false;
    cx.drawImage(bmp, 0, 0, SIZE, SIZE);
    bmp.close();
    const d = cx.getImageData(0, 0, SIZE, SIZE).data;
    const px = new Float32Array(SIZE * SIZE);
    for (let i = 0; i < px.length; i++) px[i] = terrarium(d[i * 4]!, d[i * 4 + 1]!, d[i * 4 + 2]!);
    return { z, x, y, px };
  };
}

const key = (z: number, x: number, y: number) => `${z}/${x}/${y}`;

/** Elevation at a place from tiles of a fixed zoom, kept in a small cache. */
export class StableGround {
  private tiles = new Map<string, ElevationTile | 'none'>();
  private inflight = new Map<string, Promise<void>>();
  constructor(private read: TileReader, private zoom = GROUND_ZOOM) {}

  /** The real height (m) at a place, undefined where its tile has not loaded; 0 where there is no elevation data at all. */
  at(lng: number, lat: number): number | undefined {
    const [u, v] = worldTile(lng, lat, this.zoom);
    const x = Math.floor(u), y = Math.floor(v);
    const t = this.tiles.get(key(this.zoom, x, y));
    if (t === undefined) return undefined;
    if (t === 'none') return 0;
    // a parent stands in: the same place in its pixels
    const k = 2 ** (this.zoom - t.z);
    return sampleTile(t, (u - x + (x % k)) / k, (v - y + (y % k)) / k);
  }

  /**
   * A fast reader for local metres around an origin (x east, y north; `mPerDeg` metres per degree of latitude, `kx` per degree of longitude): the
   * same heights as `at`, without the projection per call (the tile row is a quadratic in the latitude, exact to centimetres over kilometres) and
   * with the tiles looked up by number. Undefined where a tile has not loaded.
   */
  localReader(lng0: number, lat0: number, kx: number, mPerDeg: number): (x: number, y: number) => number | undefined {
    const z = this.zoom, n = 2 ** z;
    const [u0, v0] = worldTile(lng0, lat0, z);
    const du = n / 360 / kx;
    const phi = (lat0 * Math.PI) / 180, rad = Math.PI / 180;
    // v(lat) = n (1/2 - ln tan(pi/4 + phi/2) / (2 pi)): its first and second derivative by the latitude in degrees
    const d1 = (-n / (2 * Math.PI)) * rad / Math.cos(phi);
    const d2 = (-n / (2 * Math.PI)) * rad * rad * Math.tan(phi) / Math.cos(phi);
    const found = new Map<number, ElevationTile | 'none' | undefined>();
    return (x, y) => {
      const u = u0 + du * x;
      const dl = y / mPerDeg;
      const v = v0 + d1 * dl + 0.5 * d2 * dl * dl;
      const tx = Math.floor(u), ty = Math.floor(v);
      const id = tx * 4194304 + ty;
      let t = found.get(id);
      if (t === undefined && !found.has(id)) { t = this.tiles.get(key(z, tx, ty)); found.set(id, t); }
      if (t === undefined) return undefined;
      if (t === 'none') return 0;
      const k = 2 ** (z - t.z);
      return sampleTile(t, (u - tx + (tx % k)) / k, (v - ty + (ty % k)) / k);
    };
  }

  has(x: number, y: number): boolean {
    return this.tiles.has(key(this.zoom, x, y));
  }

  /** Loads the tiles; resolves when all are known (loaded or found missing), rejects when one could not be read (it is not remembered). */
  async load(tiles: readonly TileXY[]): Promise<void> {
    await Promise.all(tiles.map(([x, y]) => this.one(x, y)));
  }

  /** Forgets tiles, the oldest first, past those in `keep` and a few spare ones: called after a build, never between loading and building. */
  trim(keep: readonly TileXY[]): void {
    const kept = new Set(keep.map(([x, y]) => key(this.zoom, x, y)));
    for (const k of kept) { const t = this.tiles.get(k); if (t) { this.tiles.delete(k); this.tiles.set(k, t); } }
    let spare = this.tiles.size - kept.size;
    for (const k of this.tiles.keys()) { if (spare <= SPARE_TILES) break; if (!kept.has(k)) { this.tiles.delete(k); spare--; } }
  }

  private one(x: number, y: number): Promise<void> {
    const k = key(this.zoom, x, y);
    if (this.tiles.has(k)) return Promise.resolve();
    const running = this.inflight.get(k);
    if (running) return running;
    const p = (async () => {
      // the tile itself, or the nearest coarser one that exists: the same one every time
      let found: ElevationTile | null = null;
      for (let z = this.zoom; z >= 0 && !found; z--) found = await this.read(z, x >> (this.zoom - z), y >> (this.zoom - z));
      this.tiles.set(k, found ?? 'none');
    })().finally(() => this.inflight.delete(k));
    this.inflight.set(k, p);
    return p;
  }
}
