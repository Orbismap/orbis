import { describe, expect, it } from 'vitest';
import { localFrame, offsetLine } from './roadgeom';
import { buildRoadNet } from './roadnet';
import { hintMatcher, laneLines, measure, type RoadHint } from './roadwidth';

const hint = (o: Partial<RoadHint> = {}): RoadHint => ({ highway: 'secondary', line: [[13.4, 52.5], [13.402, 52.5]], ...o });

describe('measure', () => {
  it('takes width:lanes, then width, then the lanes with what is beside them', () => {
    expect(measure(hint({ widthLanes: '3|3.5', parkR: 'lane', width: 20 }), 'secondary', 10.5).w).toBe(8.7);
    expect(measure(hint({ width: 14, lanes: 2 }), 'secondary', 10.5)).toEqual({ w: 14, lanes: 2 });
    expect(measure(hint({ lanes: 2, parkL: 'lane', parkR: 'no', cycleR: 'lane' }), 'secondary', 10.5).w).toBe(9.8);
  });
  it('keeps a main road at least a lane with its margins wide', () => {
    expect(measure(hint({ lanes: 1, parkL: 'no', parkR: 'no' }), 'secondary', 8).w).toBe(4);
    expect(measure(hint({ width: 3 }), 'service', 3.5).w).toBe(3);
  });
  it('is not narrower than the class where nothing is said of parking', () => {
    expect(measure(hint({ lanes: 2 }), 'secondary', 10.5).w).toBe(10.5);
    expect(measure(hint({ lanes: 5 }), 'secondary', 10.5).w).toBe(15);
    expect(measure(hint(), 'secondary', 10.5)).toEqual({});
    expect(measure(hint({ lanes: 2, unmarked: true }), 'secondary', 10.5).lanes).toBe(0);
  });
});

describe('hints on the net', () => {
  const road = (cls: string, level = 0) => ({ cls, oneway: 0, level, coords: [[13.4, 52.50001], [13.402, 52.50001]] });
  const first = (cls: string, hints: RoadHint[], level = 0) => buildRoadNet([road(cls, level)], 13.401, 52.5, hints).roads.features[0]!.properties;

  it('gives a street the mapped width of the way beside it', () => {
    expect(localFrame(13.401, 52.5).to([13.4, 52.50001])[1]).toBeLessThan(2);
    expect(first('secondary', [hint({ width: 16 })]).w).toBe(16);
    expect(first('secondary', [hint({ width: 16, lanes: 1 })]).mid).toBe('');
  });
  it('leaves it alone for another class, another level, or a way that covers only a bit of it', () => {
    expect(first('minor', [hint({ width: 16 })]).w).toBe(6.5);
    expect(first('secondary', [hint({ width: 16, layer: 1 })]).w).toBe(10.5);
    expect(first('secondary', [hint({ width: 16 })], 1).w).toBe(10.5);
    expect(first('secondary', [hint({ width: 16, line: [[13.4, 52.5], [13.4003, 52.5]] })]).w).toBe(10.5);
  });
  it('changes the width by 1.5 m at most where the street runs onto a bridge (the deck keeps its class width)', () => {
    const bridge = { cls: 'secondary', oneway: 0, level: 1, bridge: true, coords: [[13.402, 52.50001], [13.403, 52.50001]] };
    const net = buildRoadNet([road('secondary'), bridge], 13.401, 52.5, [hint({ width: 16 })]).roads.features;
    expect(net.find((f) => f.properties.lv === 0)!.properties.w).toBe(12);
    expect(net.find((f) => f.properties.lv === 1)!.properties.w).toBe(10.5);
  });
});

describe('lane lines', () => {
  const ats = (l: ReturnType<typeof laneLines>) => l?.lines.map((x) => [Math.round(x.at * 100) / 100, x.centre]);
  it('splits a oneway street into its lanes, all of them dashed alike', () => {
    expect(ats(laneLines(1, { lanes: 3 }, 9))).toEqual([[1.5, false], [-1.5, false]]);
    expect(laneLines(1, { lanes: 3 }, 9)!.centres).toEqual([3, 0, -3]);
    expect(laneLines(1, { lanes: 1 }, 9)).toBeUndefined();
    // lanes narrower than 2.3 m are not drawn apart
    expect(laneLines(1, { lanes: 4 }, 8)).toBeUndefined();
  });
  it('puts the centre line between the directions, the lanes against the line on its left', () => {
    expect(ats(laneLines(0, { lanes: 4 }, 12))).toEqual([[3, false], [0, true], [-3, false]]);
    expect(ats(laneLines(0, { lanes: 3, split: [2, 1] }, 9))).toEqual([[1.5, true], [-1.5, false]]);
    // three lanes without forward/backward: not known where the centre is
    expect(laneLines(0, { lanes: 3 }, 9)).toBeUndefined();
  });
  it('keeps the lanes on their band, beside the parking', () => {
    // 2 lanes of 3 m, parking 2.2 m on the right: the band lies 1.1 m left of the middle
    expect(measure(hint({ lanes: 2, parkR: 'lane', parkL: 'no' }), 'secondary', 10.5)).toMatchObject({ w: 8.2, band: 6 });
    expect(ats(laneLines(0, { lanes: 2, band: 6, shift: 1.1 }, 8.2))).toEqual([[1.1, true]]);
  });
  it('offsetLine moves a bend to its left by the same distance', () => {
    const out = offsetLine([[0, 0], [10, 0], [10, 10]], 1);
    expect(out[0]).toEqual([0, 1]);
    expect(out[1]![0]).toBeCloseTo(9);
    expect(out[1]![1]).toBeCloseTo(1);
    expect(out[2]).toEqual([9, 10]);
  });
  it('on the net: a mapped four-lane street gets three lines, one arrow per lane on a oneway one', () => {
    const road = (oneway: number) => ({ cls: 'secondary', oneway, level: 0, coords: [[13.4, 52.50001], [13.402, 52.50001]] });
    const two = buildRoadNet([road(0)], 13.401, 52.5, [hint({ lanes: 4, width: 14 })]);
    expect(two.marks.features).toHaveLength(3);
    // the line between the directions is solid, the two between the lanes dashed
    expect(two.marks.features.map((f) => f.properties.mid).sort()).toEqual(['a', 'a', 's']);
    // two lanes, one each way: the usual dashed centre line
    expect(buildRoadNet([road(0)], 13.401, 52.5, [hint({ lanes: 2, width: 9 })]).marks.features.map((f) => f.properties.mid)).toEqual(['a']);
    const one = buildRoadNet([road(1)], 13.401, 52.5, [hint({ lanes: 2, width: 7 })]);
    expect(one.marks.features).toHaveLength(1);
    expect(one.arrows.features.length % 2).toBe(0);
    expect(one.arrows.features.length).toBeGreaterThan(0);
  });
  it('reads the lanes of a way that runs against the line the other way round', () => {
    const fr = localFrame(13.401, 52.5);
    const line = [fr.to([13.4, 52.50001]), fr.to([13.402, 52.50001])];
    const way = (o: Partial<RoadHint>) => hint({ lanes: 3, lanesF: 2, lanesB: 1, width: 10, parkL: 'lane', parkR: 'no', ...o });
    expect(hintMatcher([way({})], fr.to)(line, 'secondary', 10.5)).toMatchObject({ split: [2, 1], shift: -1.1 });
    expect(hintMatcher([way({ line: [[13.402, 52.5], [13.4, 52.5]] })], fr.to)(line, 'secondary', 10.5)).toMatchObject({ split: [1, 2], shift: 1.1 });
  });
});
