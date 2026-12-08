import { afterEach, describe, expect, it, vi } from 'vitest';
import { tileOf } from '../../data/tilePoints';
import type { BridgeSample } from '../../ext/types';
import { bridgesOfTiles } from './source';
import type { HintReader } from './hints';
import { tilesCovering, tilesOfGroup, TileFeed, TILE_ZOOM, type Feature, type TileData, type TileSink } from './tiles';

const N = 2 ** TILE_ZOOM;
/** the longitude of the west edge of tile column x */
const west = (x: number) => (x / N) * 360 - 180;
const LAT = 37.82;
const [X, Y] = tileOf(-122.4785, LAT, TILE_ZOOM);
const feature = (props: Record<string, unknown>, coordinates: number[][]): Feature => ({ properties: props, geometry: { type: 'LineString', coordinates } });
const empty = (): TileData => ({ bridges: [], ground: [], water: [], waterway: [] });

describe('tilesCovering', () => {
  it('covers a box, and keeps the middle ones when it would be too many', () => {
    expect(tilesCovering([-122.49, 37.81, -122.47, 37.83])).toContainEqual([X, Y]);
    const wide = tilesCovering([-123, 37, -121, 39], 10);
    expect(wide).toHaveLength(10);
  });
});

describe('tilesOfGroup', () => {
  const sample = (line: [number, number][], grounded: [boolean, boolean] = [false, false]) => ({ line, grounded, tunnel: false }) as unknown as BridgeSample;
  const tileKeys = (b: BridgeSample) => tilesOfGroup([b]).map(([x, y]) => `${x},${y}`);
  it('are the tiles the lines pass over, also where a long segment has no vertex in a tile', () => {
    const keys = tileKeys(sample([[west(X) + 0.01, LAT], [west(X) + 0.01 + 0.07, LAT]]));
    expect(keys).toEqual(expect.arrayContaining([`${X},${Y}`, `${X + 1},${Y}`, `${X + 2},${Y}`, `${X + 3},${Y}`]));
  });
  it('reach into the next tile when the line comes near its edge, and not otherwise', () => {
    expect(tileKeys(sample([[west(X) + 0.01, LAT], [west(X) + 0.011, LAT]]))).toEqual([`${X},${Y}`]);
    expect(tileKeys(sample([[west(X) + 0.0001, LAT], [west(X) + 0.001, LAT]]))).toContain(`${X - 1},${Y}`);
  });
  it('reach as far as the ramp is followed around an end on the ground', () => {
    // 0.003 degrees is some 260 m at this latitude: more than the margin, less than the ramp
    const line: [number, number][] = [[west(X) + 0.003, LAT], [west(X) + 0.01, LAT]];
    expect(tileKeys(sample(line))).not.toContain(`${X - 1},${Y}`);
    expect(tileKeys(sample(line, [true, false]))).toContain(`${X - 1},${Y}`);
  });
});

describe('bridgesOfTiles', () => {
  const box: [number, number, number, number] = [west(X), 37.8, west(X) + 0.02, 37.84];
  const bridge = (a: number, b: number) => feature({ class: 'motorway', brunnel: 'bridge', layer: 1 }, [[a, LAT], [(a + b) / 2, LAT], [b, LAT]]);
  /** the tiles around X, Y (a bridge stands on those its margin reaches, so they are all there unless a test leaves one out) */
  const around = (data: Record<string, TileData> = {}) => [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dy) => ({ x: X + dx, y: Y + dy, data: data[`${dx},${dy}`] ?? empty() })));

  it('keeps a bridge back that is cut off at a tile edge until the tile beyond is there, and asks for it', () => {
    const tile = empty();
    tile.bridges.push(bridge(west(X) - 0.0002, west(X) + 0.01));
    const tiles = around({ '0,0': tile }).filter((t) => t.x !== X - 1);
    const r = bridgesOfTiles(tiles, box);
    expect(r.shown).toEqual([]);
    expect(r.more).toContainEqual([X - 1, Y]);
    // with the tile beyond (it holds the other half), the bridge is whole
    const beyond = empty();
    beyond.bridges.push(bridge(west(X) - 0.01, west(X) + 0.0002));
    const whole = bridgesOfTiles(around({ '0,0': tile, '-1,0': beyond }), box);
    expect(whole.shown).toHaveLength(1);
    expect(whole.more).toEqual([]);
  });
  it('waits for the tiles a bridge that ends in the middle of a tile has around it, and asks for nothing beyond them', () => {
    const tile = empty();
    tile.bridges.push(bridge(west(X) + 0.004, west(X) + 0.01));
    tile.ground.push(feature({ class: 'motorway' }, [[west(X) + 0.01, LAT], [west(X) + 0.012, LAT]]));
    const r = bridgesOfTiles(around({ '0,0': tile }), box);
    expect(r.shown).toHaveLength(1);
    expect(r.more).toEqual([]);
    expect(bridgesOfTiles([{ x: X, y: Y, data: tile }], box).shown).toEqual([]);
  });
  it('joins the halves of a bridge that two tiles hold into one', () => {
    const a = empty(), b = empty();
    const mid = west(X);
    a.bridges.push(feature({ class: 'motorway', brunnel: 'bridge', layer: 1 }, [[mid - 0.0002, LAT], [mid + 0.005, LAT]]));
    b.bridges.push(feature({ class: 'motorway', brunnel: 'bridge', layer: 1 }, [[mid - 0.005, LAT], [mid - 0.0002, LAT]]));
    const r = bridgesOfTiles(around({ '0,0': a, '-1,0': b }), box);
    expect(r.shown).toHaveLength(1);
    expect(r.shown[0]!.line).toHaveLength(3);
  });
  it('gives the same bridge whatever order the tiles come in', () => {
    const a = empty(), b = empty();
    const mid = west(X);
    a.bridges.push(feature({ class: 'motorway', brunnel: 'bridge', layer: 1 }, [[mid - 0.0002, LAT], [mid + 0.005, LAT]]));
    b.bridges.push(feature({ class: 'motorway', brunnel: 'bridge', layer: 1 }, [[mid - 0.005, LAT], [mid - 0.0002, LAT]]));
    const tiles = around({ '0,0': a, '-1,0': b });
    expect(bridgesOfTiles(tiles.slice().reverse(), box).shown).toEqual(bridgesOfTiles(tiles, box).shown);
  });
});

describe('TileFeed with hint tiles', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const setup = (read: HintReader['read']) => {
    vi.useFakeTimers();
    // the first fetch is the address of the tiles, later ones the tiles
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.includes('{') || !url.startsWith('https://t/')
      ? { ok: true, status: 200, json: async () => ({ tiles: ['https://t/{z}/{x}/{y}'] }) }
      : { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(0) })));
    const calls: string[] = [];
    const sink: TileSink = {
      add: (x, y) => calls.push(`add ${x}/${y}`),
      addHints: (x, y, bytes) => calls.push(`hints ${x}/${y} ${bytes ? bytes.length : 'none'}`),
      useHints: () => {},
      drop: () => {},
    };
    const reader: HintReader = { ready: async () => true, read: vi.fn(read) };
    const late = vi.fn();
    return { feed: new TileFeed(sink, reader, late), calls, reader, late };
  };

  it('does not hold the bridges back for a hint tile that cannot be read, and hands it over when a later try succeeds', async () => {
    let tries = 0;
    const { feed, calls, reader, late } = setup(async () => { if (tries++ === 0) throw new Error('offline'); return new Uint8Array([1, 2, 3]); });
    await feed.load(5, 6);
    // had at once, with a placeholder without hints
    expect(feed.has(5, 6)).toBe(true);
    expect([...calls].sort()).toEqual(['add 5/6', 'hints 5/6 none']);
    expect(late).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15_001);
    expect(reader.read).toHaveBeenCalledTimes(2);
    expect(calls[calls.length - 1]).toBe('hints 5/6 3');
    expect(calls).toHaveLength(3);
    expect(late).toHaveBeenCalledTimes(1);
    // and no more tries once it has come
    await vi.advanceTimersByTimeAsync(120_000);
    expect(reader.read).toHaveBeenCalledTimes(2);
  });
  it('tries again after a second failure, and a tile that is none (null) is final', async () => {
    let tries = 0;
    const a = setup(async () => { if (tries++ < 2) throw new Error('offline'); return null; });
    await a.feed.load(5, 6);
    await vi.advanceTimersByTimeAsync(15_001);
    expect(a.late).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15_001);
    expect(a.calls[a.calls.length - 1]).toBe('hints 5/6 none');
    expect(a.late).toHaveBeenCalledTimes(1);
    const b = setup(async () => null);
    await b.feed.load(7, 8);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(b.reader.read).toHaveBeenCalledTimes(1);
    expect(b.late).not.toHaveBeenCalled();
  });
  it('hands over the roads tile with the hint tile, and waits for it where only the roads archive exists', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.includes('{') || !url.startsWith('https://t/')
      ? { ok: true, status: 200, json: async () => ({ tiles: ['https://t/{z}/{x}/{y}'] }) }
      : { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(0) })));
    const calls: string[] = [];
    const sink: TileSink = { add: () => {}, addHints: (_x, _y, bytes, roads) => calls.push(`${bytes ? bytes.length : 'none'} ${roads ? roads.length : 'none'}`), useHints: (on) => calls.push(`on ${on}`), drop: () => {} };
    const none: HintReader = { ready: async () => false, read: vi.fn(async () => new Uint8Array([9])) };
    const roads: HintReader = { ready: async () => true, read: vi.fn(async () => new Uint8Array([1, 2])) };
    const feed = new TileFeed(sink, none, undefined, roads);
    await feed.load(5, 6);
    expect(calls).toEqual(['on true', 'none 2']);
    expect(none.read).not.toHaveBeenCalled();
    expect(feed.has(5, 6)).toBe(true);
  });
  it('stops retrying once disposed', async () => {
    const { feed, reader } = setup(async () => { throw new Error('offline'); });
    await feed.load(5, 6);
    feed.dispose();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(reader.read).toHaveBeenCalledTimes(1);
  });
});
