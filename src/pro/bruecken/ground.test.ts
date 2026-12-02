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

  it('does not remember a tile that could not be read: it is asked again', async () => {
    let fail = true;
    const g = new StableGround(async (z, tx, ty) => { if (fail) throw new Error('offline'); return tile(z, tx, ty, () => 7); });
    await expect(g.load([[x, y]])).rejects.toThrow('offline');
    expect(g.has(x, y)).toBe(false);
    expect(g.at(lng, lat)).toBeUndefined();
    fail = false;
    await g.load([[x, y]]);
    expect(g.at(lng, lat)).toBeCloseTo(7, 3);
  });

  it('keeps the tiles a build needs when it trims', async () => {
    const g = new StableGround(async (z, tx, ty) => tile(z, tx, ty, () => 1));
    const many = Array.from({ length: 60 }, (_, i) => [x + i, y] as const);
    await g.load(many);
    g.trim(many.slice(0, 50));
    expect(many.slice(0, 50).every(([a, b]) => g.has(a, b))).toBe(true);
    g.trim([[x, y]]);
    expect(g.has(x, y)).toBe(true);
    expect(many.filter(([a, b]) => g.has(a, b)).length).toBeLessThanOrEqual(25);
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

describe('the local reader', () => {
  it('reads what `at` reads, in local metres', async () => {
    const read: TileReader = async (z, x, y) => {
      const px = new Float32Array(512 * 512);
      for (let i = 0; i < px.length; i++) px[i] = (i % 512) * 0.5 + Math.floor(i / 512) * 0.25 + x * 1000 + y;
      return { z, x, y, px };
    };
    const g = new StableGround(read);
    const lng0 = 13.4, lat0 = 52.52, M = 111_200, kx = M * Math.cos((lat0 * Math.PI) / 180);
    await g.load(tilesOfBox([lng0 - 0.03, lat0 - 0.02, lng0 + 0.03, lat0 + 0.02]));
    const local = g.localReader(lng0, lat0, kx, M);
    for (const [x, y] of [[0, 0], [1500, -900], [-1800, 1700], [37.5, 12.25]] as const) {
      expect(local(x, y)).toBeCloseTo(g.at(lng0 + x / kx, lat0 + y / M)!, 1);
    }
  });
});
