import { describe, expect, it } from 'vitest';
import { joinPieces, type LngLat } from './chains';

const line = (...xs: number[]): LngLat[] => xs.map((x) => [13 + x * 1e-4, 52] as LngLat);

describe('joinPieces', () => {
  it('joins pieces that meet end to end into one chain', () => {
    const out = joinPieces([line(0, 1, 2), line(2, 3, 4)]);
    expect(out).toHaveLength(1);
    expect(out[0]).toHaveLength(5);
  });
  it('counts overlapping copies once (the buffer of neighbouring tiles)', () => {
    const out = joinPieces([line(0, 1, 2, 3), line(2, 3, 4, 5)]);
    expect(out).toHaveLength(1);
    expect(out[0]).toHaveLength(6);
  });
  it('splits a segment where the other tile stopped inside it, then merges', () => {
    // the first tile's copy stops at 2.5, inside the segment 2..3 of the second one
    const out = joinPieces([line(0, 1, 2, 2.5), line(2, 3, 4)]);
    expect(out).toHaveLength(1);
    expect(out[0]!.length).toBe(6);
  });
  it('keeps a branch apart from the chain it leaves', () => {
    const out = joinPieces([line(0, 1, 2), [[13.0002, 52], [13.0002, 52.0001]] as LngLat[], [[13.0002, 52], [13.0003, 52]] as LngLat[]]);
    expect(out.length).toBe(3);
  });
  it('returns nothing for nothing', () => {
    expect(joinPieces([])).toEqual([]);
    expect(joinPieces([[[0, 0]]])).toEqual([]);
  });
});

describe('joinPieces: overlapping copies with different vertices', () => {
  it('counts a stretch once when each tile kept other vertices of it (one carriageway of a viaduct came out in three pieces)', () => {
    // the stretch 3..6 lies in both copies; one has a vertex at 4 (and a hair off the line), the other at 5
    const first: LngLat[] = [[13.0000, 52], [13.0001, 52], [13.0002, 52], [13.0003, 52], [13.0004, 52.0000001], [13.0006, 52]];
    const second: LngLat[] = [[13.0003, 52], [13.0005, 52.0000002], [13.0006, 52], [13.0007, 52], [13.0008, 52]];
    const out = joinPieces([first, second]);
    expect(out).toHaveLength(1);
    expect(out[0]![0]![0]).toBeCloseTo(13.0000, 6);
    expect(out[0]![out[0]!.length - 1]![0]).toBeCloseTo(13.0008, 6);
  });
  it('does not join carriageways 6 m apart', () => {
    const a: LngLat[] = [[13.0, 52], [13.001, 52]];
    const b: LngLat[] = [[13.0, 52.00005], [13.001, 52.00005]];
    expect(joinPieces([a, b])).toHaveLength(2);
  });
});
