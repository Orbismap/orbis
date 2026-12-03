import { describe, expect, it } from 'vitest';
import type { BridgeSample } from '../../ext/types';
import { corridor, footprintOf, MAX_POLYGONS } from './footprint';

const bridge = (group: string, line: [number, number][], o: Partial<BridgeSample> = {}) => ({ id: group, group, line, widthM: 8, tunnel: false, ...o }) as BridgeSample;
/** whether a point lies in a ring (ray casting) */
const inside = (ring: number[][], [x, y]: [number, number]) => {
  let r = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if (ring[i]![1]! > y !== ring[j]![1]! > y && x < ((ring[j]![0]! - ring[i]![0]!) * (y - ring[i]![1]!)) / (ring[j]![1]! - ring[i]![1]!) + ring[i]![0]!) r = !r;
  return r;
};

describe('corridor', () => {
  const line: [number, number][] = [[13, 52.5], [13.001, 52.5], [13.002, 52.5003]];
  it('holds the line, a little beyond its ends, and the width of the deck with a margin', () => {
    const ring = corridor(line, 8)![0]!;
    for (const p of line) expect(inside(ring, p)).toBe(true);
    // 10 m to the side (4 m half width + 6 m margin: inside just short of it)
    expect(inside(ring, [13.0005, 52.5 + 9 / 111_320])).toBe(true);
    expect(inside(ring, [13.0005, 52.5 + 14 / 111_320])).toBe(false);
    expect(inside(ring, [13 - 4 / 68_000, 52.5])).toBe(true);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
  });
  it('simplifies a line that is straight to its ends', () => {
    const straight: [number, number][] = Array.from({ length: 20 }, (_, i) => [13 + i * 1e-4, 52.5] as [number, number]);
    expect(corridor(straight, 8)![0]!).toHaveLength(5);
  });
  it('is null for a line that goes nowhere', () => { expect(corridor([[13, 52.5], [13, 52.5]], 8)).toBeNull(); });
});

describe('footprintOf', () => {
  it('has a polygon per bridge and none for tunnels, null for none', () => {
    expect(footprintOf([bridge('a', [[13, 52.5], [13.001, 52.5]]), bridge('t', [[13, 52.5], [13.001, 52.5]], { tunnel: true })], [13, 52.5])).toHaveLength(1);
    expect(footprintOf([], [13, 52.5])).toBeNull();
  });
  it('leaves out the groups farthest from the centre past the cap', () => {
    const list = Array.from({ length: MAX_POLYGONS + 5 }, (_, i) => bridge(`g${i}`, [[13 + i * 1e-3, 52.5], [13 + i * 1e-3 + 1e-4, 52.5]]));
    const out = footprintOf(list, [13, 52.5])!;
    expect(out).toHaveLength(MAX_POLYGONS);
    expect(out[0]![0]![0]![0]).toBeLessThan(13.0001);
  });
});
