import { describe, expect, it } from 'vitest';
import type { XY } from '../../render/roadgeom';
import { offsetRing, ringArea, subtract, unionAll, type Poly } from './geometry';
import { buildStorey, type StoreyInput } from './storeys';
import type { WallSource } from './walls';

const box = (x: number, y: number, w: number, h: number): XY[] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
const area = (shape: readonly Poly[]) => shape.reduce((n, p) => n + ringArea(p[0]!) - p.slice(1).reduce((m, h) => m + ringArea(h), 0), 0);
const room = (x: number, y: number, w: number, h: number): WallSource => ({ points: box(x, y, w, h), levels: [0], thickness: 0.6, outline: false });
const storey = (over: Partial<StoreyInput>) => buildStorey({ level: 0, areas: [], buildings: [], walls: [], doors: [], ...over });
const covers = (shape: readonly Poly[], [x, y]: XY) => {
  const inside = (ring: XY[]) => ring.reduce((n, a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    return a[1] > y !== b[1] > y && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]) ? !n : n;
  }, false);
  return shape.some((p) => inside(p[0]!) && !p.slice(1).some(inside));
};

describe('geometry', () => {
  it('unions many overlapping rectangles into one shape', () => {
    const merged = unionAll(Array.from({ length: 100 }, (_, i) => [box(i, 0, 1.5, 1)]));
    expect(merged.failed).toBe(0);
    expect(merged.shape).toHaveLength(1);
    expect(area(merged.shape)).toBeCloseTo(100.5);
  });
  it('drops what collapses on the centimetre grid', () => {
    expect(unionAll([[box(0, 0, 0.001, 5)]]).shape).toEqual([]);
  });
  it('offsets a ring outwards whichever way it runs', () => {
    expect(ringArea(offsetRing(box(0, 0, 10, 4), 0.25))).toBeCloseTo(10.5 * 4.5);
    expect(ringArea(offsetRing(box(0, 0, 10, 4).reverse(), 0.25))).toBeCloseTo(10.5 * 4.5);
    expect(ringArea(offsetRing(box(0, 0, 10, 4), -0.25))).toBeCloseTo(9.5 * 3.5);
  });
  it('cuts openings out', () => {
    expect(area(subtract([[box(0, 0, 10, 1)]], [[box(4, -1, 2, 3)]])!)).toBeCloseTo(8);
  });
});

describe('storey', () => {
  it('joins areas that nearly touch into one floor with a wall round it', () => {
    const s = storey({ level: -1, areas: [[box(0, 0, 10, 10)], [box(10.4, 0, 10, 10)]] });
    expect(s.failed).toBe(0);
    expect(s.floor).toHaveLength(1);
    expect(s.floor[0]).toHaveLength(1);
    // one wall ring round the floor, nothing between the two areas
    expect(s.walls).toHaveLength(1);
    expect(covers(s.walls, [0, 5])).toBe(true);
    expect(covers(s.walls, [10.2, 5])).toBe(false);
  });
  it('merges the walls of rooms and opens them at a door', () => {
    const s = storey({ areas: [[box(0, 0, 20, 20)]], walls: [room(2, 2, 6, 6), room(8, 2, 6, 6)], doors: [{ at: [5, 2], width: 1.2, levels: [] }] });
    expect(covers(s.walls, [3, 2])).toBe(true);
    expect(covers(s.walls, [5, 2])).toBe(false);
    expect(covers(s.walls, [8, 5])).toBe(true);
    // tops do not overlap: the room walls are one polygon, the floor edge another
    expect(s.walls).toHaveLength(2);
  });
  it('opens the floor edge only for doors that belong to the level', () => {
    const doors = [{ at: [10, 0] as XY, width: 2, levels: [] }];
    expect(covers(storey({ buildings: [[box(0, 0, 20, 20)]], doors }).walls, [10, 0])).toBe(false);
    expect(covers(storey({ level: 1, buildings: [[box(0, 0, 20, 20)]], doors }).walls, [10, 0])).toBe(true);
  });
  it('fills slivers but keeps courtyards, and puts no edge wall on a half level', () => {
    const sliver = storey({ buildings: [[box(0, 0, 40, 40), box(2, 2, 1, 1).reverse(), box(10, 10, 10, 10).reverse()]] });
    expect(sliver.floor[0]).toHaveLength(2);
    const half = storey({ level: 0.5, areas: [[box(0, 0, 10, 10)]] });
    expect(half.floor).toHaveLength(1);
    expect(half.walls).toEqual([]);
  });
});
