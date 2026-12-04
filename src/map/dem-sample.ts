// The height of the ground at a few places, read from the same elevation tiles the map draws (unshaped).
import type { LngLat } from '../core/geo';
import { loadRaw } from './dem-protocol';
import { decodeTerrarium, DEM_SIZE } from './terrarium';

const SAMPLE_ZOOM = 15;

/** the tile and the pixel in it that hold a place */
export function demPixel([lng, lat]: LngLat, z = SAMPLE_ZOOM): { x: number; y: number; index: number } {
  const n = 2 ** z, rad = (lat * Math.PI) / 180;
  const wx = ((lng + 180) / 360) * n, wy = ((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * n;
  const x = Math.floor(wx), y = Math.floor(wy);
  const at = (f: number) => Math.min(DEM_SIZE - 1, Math.floor(f * DEM_SIZE));
  return { x, y, index: at(wy - y) * DEM_SIZE + at(wx - x) };
}

async function heights(data: ArrayBuffer): Promise<Float32Array> {
  const bmp = await createImageBitmap(new Blob([data]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const cx = new OffscreenCanvas(DEM_SIZE, DEM_SIZE).getContext('2d', { willReadFrequently: true })!;
  cx.imageSmoothingEnabled = false;
  cx.drawImage(bmp, 0, 0, DEM_SIZE, DEM_SIZE);
  bmp.close();
  return decodeTerrarium(cx.getImageData(0, 0, DEM_SIZE, DEM_SIZE).data);
}

/** Metres above sea level of every place, in their order; each tile is loaded once. */
export async function sampleDem(places: readonly LngLat[], signal: AbortSignal): Promise<number[]> {
  const tiles = new Map<string, Promise<Float32Array>>();
  return Promise.all(places.map(async (p) => {
    const { x, y, index } = demPixel(p);
    let tile = tiles.get(`${x}/${y}`);
    if (!tile) tiles.set(`${x}/${y}`, (tile = loadRaw(SAMPLE_ZOOM, x, y, signal).then(heights)));
    return (await tile)[index]!;
  }));
}
