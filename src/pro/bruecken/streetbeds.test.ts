import { describe, expect, it } from 'vitest';
import type { XY } from './deck';
import { PATH_TOP, ROAD_TOP } from './roads';
import { shapedBy } from './shape-eval';
import { ShapeSink } from './shapes';
import { hollows, shapeStreets, type GroundStreet } from './streetbeds';

const ORIGIN: [number, number] = [13.4, 52.5];
const fromLocal = ([x, y]: XY): [number, number] => [ORIGIN[0] + x / (111_200 * Math.cos((ORIGIN[1] * Math.PI) / 180)), ORIGIN[1] + y / 111_200];
const p: XY[] = Array.from({ length: 21 }, (_, i) => [i * 6, 0]);
/** a street along x at the level `z` */
const street = (z = 34, path = false): GroundStreet => ({ p, top: p.map(() => z + (path ? PATH_TOP : ROAD_TOP)), carried: p.map(() => false), mouth: [false, false], width: 6, path });

/** the terrain `h` at (x, y) as the shapes of the streets draw it */
function drawnAt(streets: GroundStreet[], h: (x: number, y: number) => number) {
  const sink = new ShapeSink(ORIGIN);
  shapeStreets(sink, streets, h, h, fromLocal);
  const groups = sink.finish();
  return (x: number, y: number) => {
    const [lng, lat] = fromLocal([x, y]);
    return groups.reduce((v, g) => shapedBy(g.shapes, (lng - g.anchor[0]) * 111_200 * Math.cos((g.anchor[1] * Math.PI) / 180), (lat - g.anchor[1]) * 111_200, v), h(x, y));
  };
}
const across = (drawn: (x: number, y: number) => number) => {
  const out: number[] = [];
  for (let x = 3; x <= 117; x += 2) for (let y = -3.7; y <= 3.7; y += 0.5) out.push(drawn(x, y));
  return out;
};

describe('the terrain under a street', () => {
  it('lies under the kerb along the whole street and across it, whatever it did before', () => {
    for (const v of across(drawnAt([street()], (x, y) => 34 + Math.max(0, y) * 0.1 + (x > 40 && x < 55 ? 1.5 : 0)))) expect(v).toBeLessThan(34 + ROAD_TOP - 0.05);
  });

  it('is raised to the street where it lies well under it', () => {
    // raised to the street's ground, then cleared a little like the rest
    for (const v of across(drawnAt([street()], () => 33.5))) expect(v).toBeCloseTo(33.95, 5);
  });

  it('is not lifted over a street by the raising of a higher way beside it', () => {
    const beside: GroundStreet = { ...street(35, true), p: p.map(([x]) => [x, 6]), width: 2 };
    for (const v of across(drawnAt([street(), beside], () => 33.5))) expect(v).toBeLessThan(34 + ROAD_TOP - 0.05);
  });

  it('is not filled where it is a pit, nor shaped where a ramp carries the street', () => {
    expect(hollows(street(), () => 30)).toEqual([]);
    expect(shapeStreets(new ShapeSink(ORIGIN), [{ ...street(), carried: p.map(() => true) }], () => 33, () => 33, fromLocal)).toBe(0);
  });
});
