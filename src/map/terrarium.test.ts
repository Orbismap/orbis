import { describe, expect, it } from 'vitest';
import { decodeTerrarium, encodeTerrarium, terrariumHeight } from './terrarium';

describe('terrarium', () => {
  it('reads the heights of known pixels', () => {
    expect(terrariumHeight(128, 0, 0)).toBe(0);
    expect(terrariumHeight(128, 37, 128)).toBe(37.5);
    expect(terrariumHeight(127, 255, 255)).toBeCloseTo(-1 / 256, 10);
  });

  it('decode, encode: the same bytes, every colour of a stride through all 2^24, and the corners', () => {
    const n = 1 << 18;
    const px = new Uint8ClampedArray(n * 4);
    // every 64th value of the 24 bits, offset so that the low bits vary too, plus the first and last values
    for (let i = 0; i < n; i++) {
      const e = i === 0 ? 0 : i === n - 1 ? 0xffffff : (i * 64 + (i % 61)) & 0xffffff;
      px[i * 4] = e >> 16; px[i * 4 + 1] = (e >> 8) & 255; px[i * 4 + 2] = e & 255; px[i * 4 + 3] = 255;
    }
    const h = decodeTerrarium(px);
    const back = new Uint8ClampedArray(px.length);
    for (let i = 0; i < n; i++) encodeTerrarium(h[i]!, back, i);
    expect(Buffer.from(back).equals(Buffer.from(px))).toBe(true);
  });

  it('a Float32 holds every height exactly (no rounding on the way)', () => {
    for (let e = 0; e < 0x1000000; e += 4099) {
      const d = (e >> 16) * 256 + ((e >> 8) & 255) + (e & 255) / 256 - 32768;
      expect(new Float32Array([d])[0]).toBe(d);
    }
  });

  it('encodes a height to 1/256 m, and clamps outside the range', () => {
    const px = new Uint8ClampedArray(4);
    encodeTerrarium(12.3456, px, 0);
    expect(terrariumHeight(px[0]!, px[1]!, px[2]!)).toBeCloseTo(12.3456, 2);
    expect(Math.abs(terrariumHeight(px[0]!, px[1]!, px[2]!) - 12.3456)).toBeLessThanOrEqual(1 / 512 + 1e-9);
    expect(px[3]).toBe(255);
    encodeTerrarium(1e9, px, 0);
    expect([px[0], px[1], px[2]]).toEqual([255, 255, 255]);
  });
});
