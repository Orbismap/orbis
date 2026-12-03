import { describe, expect, it } from 'vitest';
import { tileOf } from '../../data/tilePoints';
import type { LngLat } from './chains';
import { inclineFor, matchLines, matchOutline, matchSteps, outlineReach, ringsNear } from './hint-match';
import type { HintArea, HintLine, HintStep } from './hints';

const LNG = 13.4, LAT = 52.5, KX = 111_320 * Math.cos((LAT * Math.PI) / 180);
/** metres east and north of a place in Berlin to [lng, lat] */
const at = (x: number, y: number): LngLat => [LNG + x / KX, LAT + y / 111_320];
const line = (...pts: [number, number][]) => pts.map(([x, y]) => at(x, y));
const rect = (x0: number, y0: number, x1: number, y1: number) => line([x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]);
const TILE = tileOf(LNG, LAT, 14);
const area = (key: string, ring: LngLat[], o: Partial<HintArea> = {}): HintArea => ({ key, ring, tile: TILE, ...o });

describe('matchOutline', () => {
  const outline = area('w1', rect(-10, -10, 110, 10));
  it('takes a piece that lies in the outline', () => {
    const m = matchOutline(line([0, 0], [100, 0]), 2, [outline]);
    expect(m?.key).toBe('w1');
    expect(m?.share).toBeCloseTo(1);
  });
  it('takes a piece that is inside over 60 % of its length, not one that is inside over less', () => {
    // 70 % in (x up to 110 of 0..157), 40 % in
    expect(matchOutline(line([0, 0], [157, 0]), 1, [outline])?.share).toBeGreaterThan(0.6);
    expect(matchOutline(line([0, 0], [300, 0]), 1, [outline])).toBeNull();
  });
  it('widens the outline by 2 m', () => {
    expect(matchOutline(line([0, 11.5], [100, 11.5]), 1, [outline])).not.toBeNull();
    expect(matchOutline(line([0, 13], [100, 13]), 1, [outline])).toBeNull();
  });
  it('takes the outline that has the layer of the piece when both have one, else the one that holds most of it', () => {
    const upper = area('w2', rect(-10, -10, 110, 10), { layer: 2 }), lower = area('w3', rect(-10, -10, 200, 10), { layer: 1 });
    expect(matchOutline(line([0, 0], [100, 0]), 2, [lower, upper])?.key).toBe('w2');
    expect(matchOutline(line([0, 0], [100, 0]), 1, [upper, lower])?.key).toBe('w3');
    // no layer on the outlines: by the share inside, then by the key
    const a = area('w5', rect(-10, -10, 110, 10)), b = area('w4', rect(-10, -10, 60, 10));
    expect(matchOutline(line([0, 0], [100, 0]), 1, [a, b])?.key).toBe('w5');
    const c = area('w7', rect(-10, -10, 110, 10)), d = area('w6', rect(-10, -10, 110, 10));
    expect(matchOutline(line([0, 0], [100, 0]), undefined, [c, d])?.key).toBe('w6');
    expect(matchOutline(line([0, 0], [100, 0]), undefined, [d, c])?.key).toBe('w6');
  });
  it('counts the pieces of an outline that a tile edge cut together', () => {
    const west = area('w1', rect(-10, -10, 50, 10)), east = area('w1', rect(50, -10, 110, 10), { tile: [TILE[0] + 1, TILE[1]] });
    expect(matchOutline(line([0, 0], [100, 0]), 1, [west])).toBeNull();
    expect(matchOutline(line([0, 0], [100, 0]), 1, [east, west])?.seed).toHaveLength(2);
  });
  it('finds nothing where there is nothing', () => {
    expect(matchOutline(line([0, 0], [100, 0]), 1, [])).toBeNull();
    expect(matchOutline(line([0, 500], [100, 500]), 1, [outline])).toBeNull();
  });
});

describe('outlineReach', () => {
  it('follows an outline into the next tile, and stands on every tile it reaches', () => {
    const [x, y] = TILE;
    // a ring that reaches the east edge of its tile (the tile is some 1.5 km wide: its east edge is at this longitude)
    const east = ((x + 1) / 2 ** 14) * 360 - 180;
    const here = area('w1', [[east - 0.0004, LAT], [east + 0.0001, LAT], [east + 0.0001, LAT + 0.0002], [east - 0.0004, LAT + 0.0002], [east - 0.0004, LAT]]);
    const next = area('w1', [[east - 0.0001, LAT], [east + 0.0004, LAT], [east + 0.0004, LAT + 0.0002], [east - 0.0001, LAT + 0.0002], [east - 0.0001, LAT]], { tile: [x + 1, y] });
    const far = area('w1', rect(5000, 0, 5100, 10), { tile: [x + 9, y] });
    const r = outlineReach([here], [far, next, here]);
    expect(r.rings).toHaveLength(2);
    expect(r.rings).toContain(next);
    expect(r.tiles).toEqual(expect.arrayContaining([[x, y], [x + 1, y]]));
    // the same whatever order the rings are in
    expect(outlineReach([here], [here, next, far]).rings).toEqual(r.rings);
  });
  it('lists the tile it would continue in even when that tile is not loaded', () => {
    const [x, y] = TILE;
    const east = ((x + 1) / 2 ** 14) * 360 - 180;
    const here = area('w1', [[east - 0.0004, LAT], [east + 0.0001, LAT], [east + 0.0001, LAT + 0.0002], [east - 0.0004, LAT + 0.0002], [east - 0.0004, LAT]]);
    expect(outlineReach([here], [here]).tiles).toContainEqual([x + 1, y]);
  });
  it('stays in its own tile where it does not come near the edge', () => {
    const mid = area('w1', rect(-10, -10, 10, 10));
    expect(outlineReach([mid], [mid]).tiles).toEqual([TILE]);
  });
  it('picks the rings near a piece', () => {
    const near = area('w1', rect(-10, -10, 10, 10)), far = area('w1', rect(900, 0, 910, 10));
    expect(ringsNear([near, far], line([0, 0], [20, 0]))).toEqual([near]);
  });
});

describe('matchLines', () => {
  const way = (pts: LngLat[], o: Partial<HintLine> = {}): HintLine => ({ line: pts, structure: 'beam', ...o });
  it('takes a way that runs along the piece', () => {
    expect(matchLines(line([0, 0], [100, 0]), 1, [way(line([0, 1.5], [100, 1.5]))])).toHaveLength(1);
  });
  it('takes no way beside it: its mean distance must be 3 m at most', () => {
    expect(matchLines(line([0, 0], [100, 0]), 1, [way(line([0, 4], [100, 4]))])).toHaveLength(0);
    expect(matchLines(line([0, 0], [100, 0]), 1, [way(line([0, 12], [100, 12]))])).toHaveLength(0);
  });
  it('wants 60 % of the shorter line to overlap: a way cut at a tile edge (shorter than the piece) counts', () => {
    expect(matchLines(line([0, 0], [100, 0]), 1, [way(line([0, 0], [40, 0]))])).toHaveLength(1);
    // a way that goes on beyond the piece: 40 % of the piece
    expect(matchLines(line([0, 0], [100, 0]), 1, [way(line([60, 0], [300, 0]))])).toHaveLength(0);
    expect(matchLines(line([0, 0], [100, 0]), 1, [way(line([30, 0], [300, 0]))])).toHaveLength(1);
  });
  it('wants the same layer when both have one', () => {
    expect(matchLines(line([0, 0], [100, 0]), 2, [way(line([0, 0], [100, 0]), { layer: 1 })])).toHaveLength(0);
    expect(matchLines(line([0, 0], [100, 0]), 2, [way(line([0, 0], [100, 0]), { layer: 2 }), way(line([0, 0], [100, 0]))])).toHaveLength(2);
  });
  it('runs either way', () => {
    expect(matchLines(line([100, 0], [0, 0]), 1, [way(line([0, 1], [100, 1]))])).toHaveLength(1);
  });
});

describe('matchSteps', () => {
  const flight = (pts: LngLat[], o: Partial<HintStep> = {}): HintStep => ({ line: pts, incline: 'up', stepCount: 12, ...o });
  it('takes the flight at the same place and says that it runs the same way', () => {
    const m = matchSteps(line([0, 0], [10, 0]), 0, [flight(line([0.5, 0.5], [10.5, 0.5]))]);
    expect(m?.hint.stepCount).toBe(12);
    expect(m?.reversed).toBe(false);
  });
  it('says that it runs against the hint when the ends are the other way round (the incline is then flipped)', () => {
    const m = matchSteps(line([10, 0], [0, 0]), 0, [flight(line([0, 0.5], [10, 0.5]))]);
    expect(m?.reversed).toBe(true);
    expect(inclineFor('up', m!.reversed)).toBe('down');
    expect(inclineFor('down', m!.reversed)).toBe('up');
    expect(inclineFor('up', false)).toBe('up');
    expect(inclineFor(undefined, true)).toBeUndefined();
  });
  it('takes no other flight, nor one of another layer', () => {
    expect(matchSteps(line([0, 0], [10, 0]), 0, [flight(line([0, 20], [10, 20]))])).toBeNull();
    expect(matchSteps(line([0, 0], [10, 0]), 0, [flight(line([0, 0], [10, 0]), { layer: 1 })])).toBeNull();
    expect(matchSteps(line([0, 0], [10, 0]), 0, [flight(line([0, 0], [10, 0]), { layer: 0 })])).not.toBeNull();
  });
  it('takes the one that lies closest where two flights run side by side, whatever their order', () => {
    const near = flight(line([0, 0.2], [10, 0.2]), { stepCount: 5 }), nearer = flight(line([0, 0.1], [10, 0.1]), { stepCount: 6 });
    expect(matchSteps(line([0, 0], [10, 0]), 0, [near, nearer])?.hint.stepCount).toBe(6);
    expect(matchSteps(line([0, 0], [10, 0]), 0, [nearer, near])?.hint.stepCount).toBe(6);
  });
});
