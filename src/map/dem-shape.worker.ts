// The worker that shapes elevation tiles (dem-shape-image.ts), so that decoding, shaping and encoding cost the main thread nothing.
import type { ShapeGroup } from '../ext/types';
import { shapeImage } from './dem-shape-image';

export interface ShapeRequest { id: number; data: ArrayBuffer; z: number; x: number; y: number; groups: ShapeGroup[] }
export interface ShapeReply { id: number; png: ArrayBuffer | null; ms: number; error?: string }

self.onmessage = async (e: MessageEvent<ShapeRequest>) => {
  const { id, data, z, x, y, groups } = e.data;
  const t0 = performance.now();
  try {
    const png = await shapeImage(data, z, x, y, groups);
    (self as unknown as Worker).postMessage({ id, png, ms: performance.now() - t0 } satisfies ShapeReply, png ? [png] : []);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, png: null, ms: performance.now() - t0, error: String(err) } satisfies ShapeReply);
  }
};
