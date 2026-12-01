import { describe, expect, it } from 'vitest';
import { solveLevels, REST_M, type LevelChain } from './levels';

const chain = (id: string, length: number, grounded: [boolean, boolean], ground: [number, number], joins: LevelChain['joins'] = [[], []]): LevelChain => ({ id, length, grounded, ground, joins });

describe('solveLevels', () => {
  it('a piece with a ground end at both ends is a ramp between them', () => {
    const out = solveLevels([chain('a', 100, [true, true], [10, 30])]);
    expect(out.get('a')![0]).toBeCloseTo(10 + REST_M);
    expect(out.get('a')![1]).toBeCloseTo(30 + REST_M);
  });
  it('a piece with a ground end and a free end (the Golden Gate span over the water) stays at the height of the ground end', () => {
    const out = solveLevels([chain('span', 343, [true, false], [53, -1])]);
    expect(out.get('span')![0]).toBeCloseTo(53 + REST_M);
    expect(out.get('span')![1]).toBeCloseTo(53 + REST_M);
  });
  it('pieces in a row are one ramp between the ground at the ends of the run, whatever the water or valley under the middle', () => {
    const out = solveLevels([
      chain('a', 100, [true, false], [67, 0], [[], [{ id: 'b', end: 0 }]]),
      chain('b', 200, [false, false], [0, 0], [[{ id: 'a', end: 1 }], [{ id: 'c', end: 0 }]]),
      chain('c', 100, [false, true], [0, 70], [[{ id: 'b', end: 1 }], []]),
    ]);
    const a = out.get('a')!, b = out.get('b')!, c = out.get('c')!;
    expect(a[0]).toBeCloseTo(67 + REST_M);
    expect(c[1]).toBeCloseTo(70 + REST_M);
    expect(a[1]).toBeCloseTo(b[0]);
    expect(b[1]).toBeCloseTo(c[0]);
    // monotone from 67 to 70, by length
    expect(a[1]).toBeGreaterThan(a[0]);
    expect(b[0]).toBeLessThan(b[1]);
    expect(b[1]).toBeLessThan(c[1]);
  });
  it('leaves out a run with no ground end anywhere', () => {
    const out = solveLevels([chain('x', 50, [false, false], [0, 0])]);
    expect(out.has('x')).toBe(false);
  });
});
