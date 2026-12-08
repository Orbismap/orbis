import { describe, expect, it } from 'vitest';
import type { XY } from '../../render/roadgeom';
import { clipLine } from '../../render/roadgeom';
import { edgeLevel } from './tracks';

describe('tracks', () => {
  it('cuts a line to a box and names the ends that run on', () => {
    const [part] = clipLine([[-20, 5], [5, 5], [40, 5]], [0, 0, 10, 10]);
    expect(part!.line).toEqual([[0, 5], [5, 5], [10, 5]]);
    expect(part!.open).toEqual([[0, 5], [10, 5]]);
  });
  it('keeps real ends closed and splits a line that leaves and returns', () => {
    expect(clipLine([[2, 2], [8, 2]], [0, 0, 10, 10])[0]!.open).toEqual([]);
    const parts = clipLine([[2, 2], [20, 2], [20, 8], [2, 8]], [0, 0, 10, 10]);
    expect(parts.map((p) => p.line)).toEqual([[[2, 2], [10, 2]], [[10, 8], [2, 8]]]);
    expect(clipLine([[20, 20], [30, 30]], [0, 0, 10, 10])).toEqual([]);
  });
  it('gives a platform edge the level of its platform, else of its track', () => {
    const line: XY[] = [[0, 0], [50, 0]];
    const platform = { rings: [[[0, 0], [50, 0], [50, 8], [0, 8], [0, 0]] as XY[]], level: 2 };
    const track = { line: [[0, -1.7], [50, -1.7]] as XY[], level: -2 };
    expect(edgeLevel(line, [platform], [track])).toBe(2);
    expect(edgeLevel(line, [], [track])).toBe(-2);
    expect(edgeLevel(line, [], [])).toBeNull();
  });
});
