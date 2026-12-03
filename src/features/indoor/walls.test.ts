import { describe, expect, it } from 'vitest';
import type { XY } from '../../render/roadgeom';
import { buildWalls, type WallSource } from './walls';

const room = (points: XY[], over: Partial<WallSource> = {}): WallSource => ({ points: [...points, points[0]!], levels: [0], thickness: 0.6, outline: false, ...over });
const square = (x: number) => room([[x, 0], [x + 10, 0], [x + 10, 10], [x, 10]]);
const xs = (q: XY[]) => [Math.min(...q.map((p) => p[0])), Math.max(...q.map((p) => p[0]))];
/** the quads along the bottom edge (y = 0) */
const bottom = (quads: XY[][]) => quads.filter((q) => q.every((p) => Math.abs(p[1]) < 0.31)).map(xs).sort((a, b) => a[0]! - b[0]!);

describe('walls', () => {
  it('builds a quad per edge, extended by half the thickness', () => {
    const quads = buildWalls([square(0)], []).byLevel.get(0)!.full;
    expect(quads).toHaveLength(4);
    for (const q of quads) expect(q).toHaveLength(5);
    expect(bottom(quads)).toEqual([[-0.3, 10.3]]);
  });
  it('builds an edge shared by two rooms once, per level', () => {
    expect(buildWalls([square(0), square(10)], []).byLevel.get(0)!.full).toHaveLength(7);
    const two = buildWalls([square(0), { ...square(10), levels: [1] }], []);
    expect(two.byLevel.get(0)!.full).toHaveLength(4);
    expect(two.byLevel.get(1)!.full).toHaveLength(4);
  });
  it('keeps the thicker outline where a room edge lies on it', () => {
    const quads = buildWalls([square(0), { ...square(0), thickness: 1, outline: true }], []).byLevel.get(0)!.full;
    expect(quads).toHaveLength(4);
    expect(Math.max(...quads.flat().map((p) => p[0]))).toBeCloseTo(10.5);
  });
  it('cuts a gap for a door on or near an edge', () => {
    const w = buildWalls([square(0)], [{ at: [4, 0.3], width: 2, levels: [] }]);
    expect(bottom(w.byLevel.get(0)!.pieces)).toEqual([[-0.3, 3], [5, 10.3]]);
    expect([...w.doorsUsed]).toEqual([0]);
  });
  it('ignores a door too far away or on another level', () => {
    const w = buildWalls([square(0)], [{ at: [4, 0.8], width: 2, levels: [] }, { at: [4, 0], width: 2, levels: [3] }]);
    expect(bottom(w.byLevel.get(0)!.pieces)).toHaveLength(1);
    expect(w.doorsUsed.size).toBe(0);
  });
  it('opens both edges when the door is the vertex between them, extensions included', () => {
    const split = room([[0, 0], [5, 0], [10, 0], [10, 10], [0, 10]]);
    const quads = buildWalls([split], [{ at: [5, 0], width: 1, levels: [] }]).byLevel.get(0)!.pieces;
    expect(bottom(quads)).toEqual([[-0.3, 4.5], [5.5, 10.3]]);
  });
  it('gives the outline its entrances without a level only on the ground floor', () => {
    const outline = { ...square(0), levels: [0, 1], outline: true, thickness: 1 };
    const w = buildWalls([outline], [{ at: [5, 0], width: 2, levels: [] }]);
    expect(w.byLevel.get(0)!.pieces).toHaveLength(5);
    expect(w.byLevel.get(1)!.pieces).toHaveLength(4);
  });
});
