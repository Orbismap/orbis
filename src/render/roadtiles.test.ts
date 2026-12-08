import { describe, expect, it } from 'vitest';
import { tileBox } from '../map/shape-dem';
import { buildRoadNet, type RawRoad } from './roadnet';
import { ownSquares, type TileId } from './roadtiles';

const A: TileId = [15, 9647, 12319], B: TileId = [15, 9648, 12319];
const [, south, seam, north] = tileBox(...A);
const lat = (south + north) / 2;
const road = (tile: TileId, from: number, to: number, dy = 0): RawRoad => ({ cls: 'secondary', oneway: 1, level: 0, coords: [[seam + from, lat + dy], [seam + to, lat + dy]], tile });

describe('roadtiles', () => {
  it('a road that two tiles carry beyond their edges comes out once', () => {
    // 0.001 degrees is about 84 m here; each tile's copy reaches into the other and lies 0.2 m beside it
    const net = buildRoadNet([road(A, -0.001, 0.0002), road(B, -0.0002, 0.001, 0.000002)], seam, lat);
    expect(net.roads.features).toHaveLength(1);
    const x = net.roads.features[0]!.geometry.coordinates.map((c) => c[0]!);
    expect(Math.min(...x)).toBeCloseTo(seam - 0.001, 6);
    expect(Math.max(...x)).toBeCloseTo(seam + 0.001, 6);
    // arrows every 36 m, none of them double
    const at = net.arrows.features.map((f) => f.geometry.coordinates[0]!).sort((a, b) => a - b);
    for (let i = 1; i < at.length; i++) expect(at[i]! - at[i - 1]!).toBeGreaterThan(0.0003);
  });
  it('a coarser tile leaves out what a finer one that is there covers', () => {
    const parent: TileId = [14, 4823, 6159];
    const squares = ownSquares([parent, A])(parent);
    expect(squares).toHaveLength(3);
    expect(squares.map(String)).not.toContain(String(A));
    expect(ownSquares([parent, A])(A)).toEqual([A]);
  });
});
