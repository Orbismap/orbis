import { describe, expect, it } from 'vitest';
import { coverageGaps } from './coveragegaps';

const LAT = 52.3;
const east = (m: number): [number, number] => [13 + m / (111_320 * Math.cos((LAT * Math.PI) / 180)), LAT];
const north = (p: [number, number], m: number): [number, number] => [p[0], p[1] + m / 111_320];

describe('coverageGaps', () => {
  const road = [east(0), east(300)];

  it('leaves a photographed road alone, also beside the line', () => {
    expect(coverageGaps([road], [[north(east(0), 10), north(east(300), 10)]])).toEqual([]);
  });

  it('marks the whole road without photos', () => {
    const [gap] = coverageGaps([road], []);
    expect(gap![0]).toEqual(road[0]);
    expect(gap![gap!.length - 1]![0]).toBeCloseTo(road[1]![0], 6);
  });

  it('marks only the uncovered part', () => {
    const gaps = coverageGaps([road], [[east(0), east(100)]]);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]![0]![0]).toBeGreaterThan(east(110)[0]);
  });

  it('ignores a short hole', () => {
    expect(coverageGaps([road], [[east(0), east(130)], [east(180), east(300)]])).toEqual([]);
  });
});
