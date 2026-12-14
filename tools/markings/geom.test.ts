import { describe, expect, it } from 'vitest';
// @ts-expect-error plain script module without types
import { arrowCode, bearing, heading, stopDirection, stripes } from './geom.mjs';

describe('road marking geometry', () => {
  it('reads the arrow code of a pictogram', () => {
    expect(arrowCode('RMS RP-4 5.00m')).toBe('RP-4');
    expect(arrowCode('RP-1')).toBe('RP-1');
    expect(arrowCode('RMS RP-FSEnde-2 5.00m')).toBeUndefined();
    expect(arrowCode('Radfahrer')).toBeUndefined();
  });

  it('gives a direction as degrees clockwise from north', () => {
    expect([[0, 1], [1, 0], [0, -1], [-1, 0]].map(bearing)).toEqual([0, 90, 180, 270]);
  });

  it('points an arrow to the stop line ahead, the nearer one if there are two', () => {
    const ahead = [[20, -2], [20, 2]], behind = [[-50, -2], [-50, 2]];
    expect(heading([0, 0], [1, 0], [ahead, behind])).toEqual([1, 0]);
    expect(heading([0, 0], [-1, 0], [ahead, behind])).toEqual([1, -0]);
    expect(heading([0, 0], [1, 0], [[[20, 5], [20, 9]]])).toBeUndefined();
  });

  it('passes over a stop line that stands for the other direction', () => {
    // the crossing lies north of the line at y = 10: it stops northbound traffic
    const stop = [[-3, 10], [3, 10]];
    const goes = stopDirection(stop, [[[-3, 13], [3, 13]]]);
    expect(goes[1]).toBeCloseTo(1);
    expect(heading([0, 20], [0, 1], [[...stop, goes], [[-3, 80], [3, 80]]])).toEqual([0, 1]);
  });

  it('cuts zebra bars inside the outline, across the long side', () => {
    const bars: number[][][] = stripes([[0, 0], [8, 0], [8, 4], [0, 4], [0, 0]]);
    expect(bars).toHaveLength(8);
    for (const p of bars.flat()) { expect(p[0]).toBeGreaterThanOrEqual(0); expect(p[0]).toBeLessThanOrEqual(8); }
    expect(Math.max(...bars[0].map((p) => p[1])) - Math.min(...bars[0].map((p) => p[1]))).toBeCloseTo(4);
  });
});
