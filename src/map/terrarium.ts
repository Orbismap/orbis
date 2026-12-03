// Terrarium: a height in metres from the three colour channels, r * 256 + g + b / 256 - 32768. A Float32 holds every value of it exactly (24 bits),
// so a tile read into heights and written back is the same to the last bit.

/** the size of the elevation tiles (px) */
export const DEM_SIZE = 512;

export const terrariumHeight = (r: number, g: number, b: number): number => r * 256 + g + b / 256 - 32768;

/** the heights of RGBA pixels */
export function decodeTerrarium(rgba: ArrayLike<number>, into = new Float32Array(rgba.length / 4)): Float32Array {
  for (let i = 0; i < into.length; i++) into[i] = terrariumHeight(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!);
  return into;
}

/** one height into the pixel at `i` of RGBA bytes (at 1/256 m, opaque) */
export function encodeTerrarium(h: number, rgba: Uint8ClampedArray | Uint8Array, i: number): void {
  const e = Math.min(0xffffff, Math.max(0, Math.round((h + 32768) * 256)));
  rgba[i * 4] = (e >> 16) & 255;
  rgba[i * 4 + 1] = (e >> 8) & 255;
  rgba[i * 4 + 2] = e & 255;
  rgba[i * 4 + 3] = 255;
}
