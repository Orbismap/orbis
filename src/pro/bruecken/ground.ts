// The ground the bridges stand on, read from elevation tiles of its own. MapLibre's `queryTerrainElevation` answers from whatever tile the
// terrain has loaded at that moment, and which zoom that is depends on the camera (tilt, distance, rotation): turning around a bridge changed
// the ground under it, and with it the height, the piers and the ramps. Here every place is read from the tile of ONE fixed zoom (or, where that
// does not exist, from the same coarser parent every time), so the same bridge gets the same ground whatever the camera does, and a build
// waits until all the tiles it needs are there instead of taking 0 for the missing ones.

/** the zoom the ground is read at: about 1.5 m per pixel where the tiles are LIDAR, and the tiles are shared by all bridges around */
export const GROUND_ZOOM = 13;
const SIZE = 512;
/** tiles kept in memory (1 MB each) */
const MAX_TILES = 40;

export type TileXY = readonly [x: number, y: number];

/** A decoded elevation tile (m, Terrarium encoding); `z` is the zoom the pixels belong to, which is coarser than asked for where the tile did not exist. */
export interface ElevationTile { z: number; x: number; y: number; px: Float32Array }
/** Reads the tile z/x/y, or null where there is none. */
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

/** A tile read from the web (Mapterhorn, Terrarium, 512 px), as pixels; null where the server has none. */
export function webReader(base: string): TileReader {
  return async (z, x, y) => {
    try {
      const r = await fetch(`${base}/${z}/${x}/${y}.webp`);
      if (!r.ok) return null;
      const bmp = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      const canvas = new OffscreenCanvas(bmp.width, bmp.height);
      const cx = canvas.getContext('2d', { willReadFrequently: true })!;
      cx.drawImage(bmp, 0, 0);
      bmp.close();
      const d = cx.getImageData(0, 0, canvas.width, canvas.height).data;
      const px = new Float32Array(SIZE * SIZE);
      for (let i = 0; i < px.length; i++) px[i] = terrarium(d[i * 4]!, d[i * 4 + 1]!, d[i * 4 + 2]!);
      return { z, x, y, px };
    } catch {
      return null;
    }
  };
}

const key = (z: number, x: number, y: number) => `${z}/${x}/${y}`;

/** Elevation at a place from tiles of a fixed zoom, kept in a small cache. */
export class StableGround {
  private tiles = new Map<string, ElevationTile | 'none'>();
  private inflight = new Map<string, Promise<void>>();
  constructor(private read: TileReader, private zoom = GROUND_ZOOM) {}

  /** The tile that answers for z/x/y (its own, or the nearest parent that exists), undefined while it is not known. */
  private lookup(x: number, y: number): ElevationTile | 'none' | undefined {
    const t = this.tiles.get(key(this.zoom, x, y));
    if (t) { this.tiles.delete(key(this.zoom, x, y)); this.tiles.set(key(this.zoom, x, y), t); }
    return t;
  }

  /** The real height (m) at a place, undefined where its tile has not loaded; 0 where there is no elevation data at all. */
  at(lng: number, lat: number): number | undefined {
    const [u, v] = worldTile(lng, lat, this.zoom);
    const x = Math.floor(u), y = Math.floor(v);
    const t = this.lookup(x, y);
    if (t === undefined) return undefined;
    if (t === 'none') return 0;
    // a parent stands in: the same place in its pixels
    const k = 2 ** (this.zoom - t.z);
    return sampleTile(t, (u - x + (x % k)) / k, (v - y + (y % k)) / k);
  }

  has(x: number, y: number): boolean {
    return this.tiles.has(key(this.zoom, x, y));
  }

  /** Loads the tiles; resolves when all are known (loaded or found missing). */
  async load(tiles: readonly TileXY[]): Promise<void> {
    await Promise.all(tiles.map(([x, y]) => this.one(x, y)));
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
      while (this.tiles.size > MAX_TILES) this.tiles.delete(this.tiles.keys().next().value!);
    })().finally(() => this.inflight.delete(k));
    this.inflight.set(k, p);
    return p;
  }
}
