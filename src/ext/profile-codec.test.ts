import { describe, expect, it } from 'vitest';
import { decodeProfile, encodeProfile, fromGrid, lineProfile, profileHeightAt, toGrid } from './profile-codec';

describe('the height profile of the fork', () => {
  const run = { points: [{ lng: 13.4026, lat: 52.5191, z: 36.04 }, { lng: 13.40275, lat: 52.51915, z: 37.5 }, { lng: 13.4029, lat: 52.5192, z: 39.96 }] };

  it('the first point is absolute in 1e-7 degrees, the next ones are deltas, the height is always the point\'s own in decimetres', () => {
    expect(encodeProfile([run])).toBe('134026000,525191000,360,1500,500,375,1500,500,400');
  });
  it('is read back to the grid and to decimetres', () => {
    const back = decodeProfile(encodeProfile([run]))[0]!;
    expect(back.relative).toBe(false);
    back.points.forEach((p, i) => {
      expect(toGrid(p.lng)).toBe(toGrid(run.points[i]!.lng));
      expect(toGrid(p.lat)).toBe(toGrid(run.points[i]!.lat));
      expect(Math.abs(p.z - run.points[i]!.z)).toBeLessThanOrEqual(0.05 + 1e-9);
    });
  });
  it('does not drift: the deltas are those of the rounded points, so the sum is exact over a long run', () => {
    const points = Array.from({ length: 400 }, (_, i) => ({ lng: 13.4 + i * 0.00001234567, lat: 52.5 + i * 0.00000876543, z: 30 + i * 0.01 }));
    const back = decodeProfile(encodeProfile([{ points }]))[0]!.points;
    points.forEach((p, i) => { expect(toGrid(back[i]!.lng)).toBe(toGrid(p.lng)); expect(toGrid(back[i]!.lat)).toBe(toGrid(p.lat)); });
  });
  it('separates runs by ";", marks a run above the terrain with "~", and leaves out runs of one point', () => {
    const text = encodeProfile([run, { points: [{ lng: 13.5, lat: 52.5, z: 3 }, { lng: 13.5001, lat: 52.5, z: 4 }], relative: true }, { points: [{ lng: 1, lat: 1, z: 1 }] }]);
    expect(text.split(';')).toHaveLength(2);
    expect(text.split(';')[1]!.startsWith('~')).toBe(true);
    expect(decodeProfile(text).map((r) => !!r.relative)).toEqual([false, true]);
  });
  it('negative heights and negative deltas are plain integers', () => {
    const text = encodeProfile([{ points: [{ lng: -122.4, lat: 37.8, z: -2.5 }, { lng: -122.4001, lat: 37.7999, z: 0 }] }]);
    expect(text).toBe('-1224000000,378000000,-25,-1000,-1000,0');
    expect(decodeProfile(text)[0]!.points[1]!.lng).toBeCloseTo(-122.4001, 7);
    expect(fromGrid(toGrid(-122.4001))).toBeCloseTo(-122.4001, 7);
  });
  it('an empty text has no runs, and a broken run is dropped as the map does', () => {
    expect(decodeProfile('')).toEqual([]);
    expect(decodeProfile('1,2,3')).toEqual([]);
    expect(encodeProfile([])).toBe('');
  });
  it('the height at a place is interpolated along the run, and undefined off it', () => {
    const runs = decodeProfile(encodeProfile([{ points: [{ lng: 13.4, lat: 52.5, z: 10 }, { lng: 13.4002, lat: 52.5, z: 20 }] }]));
    expect(profileHeightAt(runs, 13.4001, 52.5, 2)).toBeCloseTo(15, 1);
    expect(profileHeightAt(runs, 13.4001, 52.5002, 2)).toBeUndefined();
  });
  it('the profile of a line is one run of its vertices with their heights: read back, the same points', () => {
    const line: [number, number][] = [[13.4026, 52.5191], [13.40275, 52.51915], [13.4029, 52.5192]];
    const z = [36, 37.5, 40];
    const runs = decodeProfile(lineProfile(line, z)!);
    expect(runs).toHaveLength(1);
    runs[0]!.points.forEach((p, i) => { expect(toGrid(p.lng)).toBe(toGrid(line[i]![0])); expect(toGrid(p.lat)).toBe(toGrid(line[i]![1])); expect(p.z).toBeCloseTo(z[i]!, 1); });
    expect(lineProfile([line[0]!], [1])).toBeNull();
    expect(lineProfile(line, [1, 2])).toBeNull();
  });
});
