import { describe, expect, it } from 'vitest';
import { GROUND_ZOOM, StableGround, tilesOfBox, worldTile, type ElevationTile, type TileReader } from './ground';

const SIZE = 512;
/** a tile whose height is `f(u, v)` over the tile (u, v in 0..1) */
const tile = (z: number, x: number, y: number, f: (u: number, v: number) => number): ElevationTile => {
  const px = new Float32Array(SIZE * SIZE);
  for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) px[j * SIZE + i] = f((i + 0.5) / SIZE, (j + 0.5) / SIZE);
  return { z, x, y, px };
};

describe('StableGround', () => {
  const [lng, lat] = [8.5, 47.3];
  const [u, v] = worldTile(lng, lat, GROUND_ZOOM);
  const [x, y] = [Math.floor(u), Math.floor(v)];

  it('is unknown until the tile is loaded, then reads it', async () => {
    const g = new StableGround(async (z, tx, ty) => tile(z, tx, ty, () => 420));
    expect(g.at(lng, lat)).toBeUndefined();
    await g.load([[x, y]]);
    expect(g.at(lng, lat)).toBeCloseTo(420, 3);
  });

  it('interpolates between pixels', async () => {
    const g = new StableGround(async (z, tx, ty) => tile(z, tx, ty, (a) => a * 100));
    await g.load([[x, y]]);
    expect(g.at(lng, lat)).toBeCloseTo((u - x) * 100, 1);
  });

  it('reads the same coarser parent every time where the tile does not exist', async () => {
    const asked: number[] = [];
    const read: TileReader = async (z, tx, ty) => { asked.push(z); return z <= GROUND_ZOOM - 2 ? tile(z, tx, ty, (a, b) => 100 + a * 10 + b * 10) : null; };
    const g = new StableGround(read);
    await g.load([[x, y]]);
    expect(asked).toEqual([GROUND_ZOOM, GROUND_ZOOM - 1, GROUND_ZOOM - 2]);
    const k = 4;
    const [pu, pv] = [(u - x + (x % k)) / k, (v - y + (y % k)) / k];
    expect(g.at(lng, lat)).toBeCloseTo(100 + pu * 10 + pv * 10, 1);
    // asking again does not read again
    await g.load([[x, y]]);
    expect(asked.length).toBe(3);
  });

  it('is flat where there is no elevation at all', async () => {
    const g = new StableGround(async () => null);
    await g.load([[x, y]]);
    expect(g.at(lng, lat)).toBe(0);
  });

  it('reads a tile once while it is loading', async () => {
    let reads = 0;
    const g = new StableGround(async (z, tx, ty) => { reads++; return tile(z, tx, ty, () => 1); });
    await Promise.all([g.load([[x, y]]), g.load([[x, y]])]);
    expect(reads).toBe(1);
  });
});

describe('tilesOfBox', () => {
  it('covers the box with the tiles it touches', () => {
    const [u, v] = worldTile(8.5, 47.3, GROUND_ZOOM);
    expect(tilesOfBox([8.5, 47.3, 8.5, 47.3])).toEqual([[Math.floor(u), Math.floor(v)]]);
    expect(tilesOfBox([8.4, 47.2, 8.6, 47.4]).length).toBeGreaterThan(1);
  });
});
