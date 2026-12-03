import { describe, expect, it } from 'vitest';
import type { XY } from '../../render/roadgeom';
import { venueOf, type Shape } from './venue';

const box = (x: number, y: number, w: number, h: number): Shape => [[[x, y] as XY, [x + w, y], [x + w, y + h], [x, y + h], [x, y]]];

describe('venue', () => {
  it('chains shapes within reach and leaves the rest out', () => {
    const v = venueOf([box(0, 0, 10, 10), box(30, 0, 10, 10), box(60, 0, 10, 10), box(200, 0, 10, 10)], 0);
    expect([...v.members].sort()).toEqual([0, 1, 2]);
    expect(v.box).toEqual([0, 0, 70, 10]);
  });
  it('joins a shape inside another and strips that cross far from their vertices', () => {
    expect(venueOf([box(0, 0, 200, 200), box(90, 90, 5, 5)], 1).members.size).toBe(2);
    expect(venueOf([box(0, 100, 300, 4), box(150, 0, 4, 300)], 0).members.size).toBe(2);
  });
  it('answers for points and lines nearby', () => {
    const v = venueOf([box(0, 0, 100, 100)], 0);
    expect(v.reaches([[[50, 50]]])).toBe(true);
    expect(v.reaches([[[120, 50]]])).toBe(true);
    expect(v.reaches([[[130, 50]]])).toBe(false);
    expect(v.reaches([[[130, 50], [90, 50]]])).toBe(true);
  });
});
