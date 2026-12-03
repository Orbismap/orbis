// An elevation tile as an image, shaped: decoded to heights, shaped by the shapes that touch it (`shape-dem.ts`), written back as a lossless PNG. Runs in the
// tile worker (`dem-shape.worker.ts`), or inline where there are no workers. Pixels no shape reached keep their bytes: a tile that is not changed is not
// even encoded again.
import type { ShapeGroup } from '../ext/types';
import { shapeTile } from './shape-dem';
import { decodeTerrarium, DEM_SIZE, encodeTerrarium } from './terrarium';

/** the PNG of the shaped tile, null where the shapes changed nothing */
export async function shapeImage(data: ArrayBuffer, z: number, x: number, y: number, groups: readonly ShapeGroup[]): Promise<ArrayBuffer | null> {
  // no colour conversion and no premultiplying: the colour channels are the height, to the last bit (the tile is opaque)
  const bmp = await createImageBitmap(new Blob([data]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const canvas = new OffscreenCanvas(DEM_SIZE, DEM_SIZE);
  const cx = canvas.getContext('2d', { willReadFrequently: true })!;
  cx.imageSmoothingEnabled = false;
  cx.drawImage(bmp, 0, 0, DEM_SIZE, DEM_SIZE);
  bmp.close();
  const img = cx.getImageData(0, 0, DEM_SIZE, DEM_SIZE);
  const h = decodeTerrarium(img.data);
  const before = h.slice();
  if (!shapeTile(h, z, x, y, groups)) return null;
  for (let i = 0; i < h.length; i++) if (h[i] !== before[i]) encodeTerrarium(h[i]!, img.data, i);
  cx.putImageData(img, 0, 0);
  return (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer();
}
