import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShapeGroup } from '../ext/types';

const { handlers, shaped, shapeImage } = vi.hoisted(() => ({
  handlers: new Map<string, (p: { url: string }, a: AbortController) => Promise<{ data: ArrayBuffer }>>(),
  shaped: new ArrayBuffer(7),
  shapeImage: vi.fn(async (): Promise<ArrayBuffer | null> => null),
}));
vi.mock('maplibre-gl', () => ({ addProtocol: (name: string, fn: never) => { handlers.set(name, fn); } }));
vi.mock('./dem-shape-image', () => ({ shapeImage }));

import { composeStyle } from './basemaps';
import { DEM_TILES, DEM_TILES_SHAPED, MAPTERHORN, registerDemTiles, SHAPE_VERSION } from './dem-protocol';
import { demShaping, WAIT_MS } from './dem-shaping';

const RAW = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer;
const Z = 15, X = 17603, Y = 10746; // Berlin-Mitte, the Liebknechtbrücke
/** a group at the tile's middle, with a box that holds the tile */
const group = (id: string, sig = id): ShapeGroup => ({ id, sig, anchor: [13.4027, 52.5191], shapes: [{ kind: 'pad', x: 0, y: 0, dx: 1, dy: 0, z: 30, half: 3, len: 6, blend: 14 }], box: [13.4020, 52.5185, 13.4035, 52.5195] });
const far: ShapeGroup = { ...group('far'), anchor: [2.35, 48.85], box: [2.349, 48.849, 2.351, 48.851] };

const get = (scheme: string, z: number, x: number, y: number) => handlers.get(scheme)!({ url: `${scheme}://${z}/${x}/${y}${scheme.endsWith('shaped') ? `?v=${SHAPE_VERSION}` : ''}` }, new AbortController());

beforeEach(() => {
  registerDemTiles();
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => RAW })));
  shapeImage.mockClear();
  shapeImage.mockImplementation(async () => shaped);
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('with the option off', () => {
  it('the plain protocol hands the server\'s bytes over untouched', async () => {
    const r = await get('orbis-dem', Z, X, Y);
    expect(r.data).toBe(RAW);
    expect(fetch).toHaveBeenCalledWith(`${MAPTERHORN}/${Z}/${X}/${Y}.webp`, expect.anything());
    expect(shapeImage).not.toHaveBeenCalled();
  });
  it('the sources have the plain URL, in the style and when asked', () => {
    expect(demShaping.active).toBe(false);
    expect(demShaping.template).toBe(DEM_TILES);
    const style = composeStyle({ basemap: 'orbis-dark', labels: true, terminator: false, projection: 'mercator' });
    expect((style.sources['terrain-dem'] as { tiles: string[] }).tiles).toEqual([DEM_TILES]);
    expect((style.sources['terrain-dem-shade'] as { tiles: string[] }).tiles).toEqual([DEM_TILES]);
  });
  it('even the shaped protocol only passes the bytes on (no claim: no shapes, no waiting)', async () => {
    demShaping.api.expect([[13.40, 52.51, 13.41, 52.52]]);
    demShaping.api.set([group('a')]);
    const r = await get('orbis-dem-shaped', Z, X, Y);
    expect(r.data).toBe(RAW);
    expect(shapeImage).not.toHaveBeenCalled();
  });
  it('the solver\'s elevation tiles are the server\'s, never the shaped ones: nothing under src/pro names the protocol', () => {
    expect(MAPTERHORN.startsWith('https://')).toBe(true);
    const root = fileURLToPath(new URL('../pro', import.meta.url));
    const files: string[] = [];
    const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(n)) files.push(p); } };
    walk(root);
    const offenders = files.filter((f) => !f.endsWith('.test.ts') && /orbis-dem|dem-shaping|dem-protocol/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});

describe('with a claim', () => {
  const setTiles = vi.fn();
  const refreshTiles = vi.fn();
  let release: () => void;
  const ml = { getSource: () => ({ setTiles }), refreshTiles } as never;
  beforeEach(() => {
    vi.useFakeTimers();
    setTiles.mockClear(); refreshTiles.mockClear();
    demShaping.attach(ml, ['terrain-dem', 'terrain-dem-shade']);
    release = demShaping.api.claim();
  });
  afterEach(() => { release(); demShaping.detach(); });

  it('switches the sources to the shaped URL (own cache key, with the shape version) and back', () => {
    expect(setTiles).toHaveBeenCalledTimes(2);
    expect(setTiles).toHaveBeenLastCalledWith([DEM_TILES_SHAPED]);
    expect(DEM_TILES_SHAPED).not.toBe(DEM_TILES);
    expect(DEM_TILES_SHAPED).toContain(`v=${SHAPE_VERSION}`);
    expect(demShaping.template).toBe(DEM_TILES_SHAPED);
    const style = composeStyle({ basemap: 'orbis-dark', labels: true, terminator: false, projection: 'mercator' });
    expect((style.sources['terrain-dem'] as { tiles: string[] }).tiles).toEqual([DEM_TILES_SHAPED]);
    release();
    expect(setTiles).toHaveBeenLastCalledWith([DEM_TILES]);
    expect(demShaping.template).toBe(DEM_TILES);
    release = demShaping.api.claim();
  });

  it('one owner takes its shapes out again while others keep theirs: its tiles are asked for again', async () => {
    demShaping.api.set([group('a'), far]);
    await get('orbis-dem-shaped', Z, X, Y);
    demShaping.remove(['a', 'unknown']);
    expect(demShaping.shapesFor(Z, X, Y)).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(refreshTiles).toHaveBeenCalledWith('terrain-dem', [{ z: Z, x: X, y: Y }]);
    expect(demShaping.active).toBe(true);
  });

  it('claims count: the sources stay shaped until the last is given back', () => {
    const second = demShaping.api.claim();
    release();
    expect(demShaping.active).toBe(true);
    second();
    expect(demShaping.active).toBe(false);
    release = demShaping.api.claim();
  });

  it('a tile with shapes comes out shaped; one that is not touched, or below zoom 14, as it came', async () => {
    demShaping.api.set([group('a')]);
    const r = await get('orbis-dem-shaped', Z, X, Y);
    expect(r.data).toBe(shaped);
    expect(shapeImage).toHaveBeenCalledTimes(1);
    expect((await get('orbis-dem-shaped', Z, X + 40, Y)).data).toBe(RAW);
    expect((await get('orbis-dem-shaped', 13, X >> 2, Y >> 2)).data).toBe(RAW);
    expect(shapeImage).toHaveBeenCalledTimes(1);
  });

  it('a tile that fails to be shaped is delivered unshaped', async () => {
    demShaping.api.set([group('a')]);
    shapeImage.mockRejectedValueOnce(new Error('boom'));
    expect((await get('orbis-dem-shaped', Z, X, Y)).data).toBe(RAW);
  });

  describe('waiting for shapes that are being solved', () => {
    it('does not wait where nothing is pending', async () => {
      await expect(demShaping.ready(Z, X, Y)).resolves.toBeUndefined();
    });
    it('waits for the shapes of the place, and goes on the moment they come', async () => {
      demShaping.api.expect([[13.40, 52.51, 13.41, 52.52]]);
      let done = false;
      void demShaping.ready(Z, X, Y).then(() => { done = true; });
      await vi.advanceTimersByTimeAsync(WAIT_MS - 20);
      expect(done).toBe(false);
      demShaping.api.set([group('a')]);
      await vi.advanceTimersByTimeAsync(0);
      expect(done).toBe(true);
    });
    it('gives up after WAIT_MS and delivers the tile unshaped', async () => {
      demShaping.api.expect([[13.40, 52.51, 13.41, 52.52]]);
      const p = get('orbis-dem-shaped', Z, X, Y);
      await vi.advanceTimersByTimeAsync(WAIT_MS - 1);
      expect(shapeImage).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2);
      expect((await p).data).toBe(RAW);
      expect(shapeImage).not.toHaveBeenCalled();
    });
    it('does not wait for places elsewhere', async () => {
      demShaping.api.expect([[2.3, 48.8, 2.4, 48.9]]);
      await expect(demShaping.ready(Z, X, Y)).resolves.toBeUndefined();
    });
  });

  describe('tiles delivered before their shapes were solved', () => {
    it('are asked for again, only those the shapes touch, once, debounced', async () => {
      // two tiles went out unshaped: the one at the bridge and one in Paris
      await get('orbis-dem-shaped', Z, X, Y);
      await get('orbis-dem-shaped', Z, 16597, 11274);
      demShaping.api.set([group('a'), far]);
      demShaping.api.set([group('b')]);
      expect(refreshTiles).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(400);
      // one call per source, with the tiles of the bridge and of Paris if it was delivered; each tile once
      const ids = refreshTiles.mock.calls.filter((c) => c[0] === 'terrain-dem').flatMap((c) => c[1] as { x: number; y: number }[]);
      expect(ids.filter((t) => t.x === X && t.y === Y)).toHaveLength(1);
      expect(refreshTiles.mock.calls.map((c) => c[0]).sort()).toEqual(['terrain-dem', 'terrain-dem-shade']);
      expect(ids.some((t) => t.x === X + 40)).toBe(false);
    });
    it('the same shapes again ask for nothing; changed ones (another sig) ask again; a tile delivered with them is left', async () => {
      demShaping.api.set([group('a')]);
      await get('orbis-dem-shaped', Z, X, Y);
      refreshTiles.mockClear();
      demShaping.api.set([group('a')]);
      await vi.advanceTimersByTimeAsync(400);
      expect(refreshTiles).not.toHaveBeenCalled();
      demShaping.api.set([group('a', 'changed')]);
      await vi.advanceTimersByTimeAsync(400);
      expect(refreshTiles).toHaveBeenCalled();
    });
    it('stops when the claim is given back', async () => {
      await get('orbis-dem-shaped', Z, X, Y);
      demShaping.api.set([group('a')]);
      release();
      await vi.advanceTimersByTimeAsync(400);
      expect(refreshTiles).not.toHaveBeenCalled();
      release = demShaping.api.claim();
    });
  });
});
