import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HintReader } from './hints';
import { TileFeed, type TileSink } from './tiles';

/** a sink that notes what it is told, in order */
const sink = () => {
  const calls: string[] = [];
  const s: TileSink = {
    add: (x, y, b) => { calls.push(`add ${x}/${y} ${b ? 'bytes' : 'none'}`); },
    addHints: (x, y, b) => { calls.push(`hints ${x}/${y} ${b ? 'bytes' : 'none'}`); },
    useHints: (on) => { calls.push(`use ${on}`); },
    drop: (k) => { calls.push(`drop ${k.join()}`); },
  };
  return { s, calls };
};
const reader = (o: Partial<HintReader> & { on?: boolean } = {}): HintReader & { reads: number } => {
  const r = { reads: 0, ready: o.ready ?? (async () => o.on ?? true), read: o.read ?? (async () => { r.reads++; return new Uint8Array([1]); }) };
  return r;
};

beforeEach(() => {
  // the tile server: an address, and no tile (open sea) for every tile
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('{z}') || !String(url).includes('/14/') ? new Response(JSON.stringify({ tiles: ['https://tiles.test/{z}/{x}/{y}.pbf'] })) : new Response(null, { status: 404 }))));
});
afterEach(() => vi.unstubAllGlobals());

describe('TileFeed with hint tiles', () => {
  it('says first whether there are hint tiles, then takes the tile and its hint tile; the tile counts as had when both are in', async () => {
    const { s, calls } = sink();
    const feed = new TileFeed(s, reader());
    expect(feed.has(8801, 5373)).toBe(false);
    await feed.load(8801, 5373);
    expect(calls[0]).toBe('use true');
    expect(calls).toContain('add 8801/5373 none');
    expect(calls).toContain('hints 8801/5373 bytes');
    expect(feed.has(8801, 5373)).toBe(true);
  });
  it('takes a hint tile that cannot be read for one without hints, and has the tile all the same', async () => {
    const { s, calls } = sink();
    const feed = new TileFeed(s, reader({ read: async () => { throw new Error('offline'); } }));
    await feed.load(1, 2);
    expect(calls).toContain('hints 1/2 none');
    expect(feed.has(1, 2)).toBe(true);
  });
  it('asks the hint file once for all tiles loaded together (no more than one answer to "are there hints")', async () => {
    const { s, calls } = sink();
    const ready = vi.fn(async () => true);
    const feed = new TileFeed(s, reader({ ready }));
    await Promise.all([feed.load(1, 1), feed.load(2, 2), feed.load(3, 3)]);
    expect(ready).toHaveBeenCalledTimes(1);
    expect(calls.filter((c) => c.startsWith('use'))).toEqual(['use true']);
    expect(calls.indexOf('use true')).toBe(0);
  });
  it('drops the hint tiles of the tiles it drops', async () => {
    const { s, calls } = sink();
    const feed = new TileFeed(s, reader());
    for (let i = 0; i < 66; i++) await feed.load(i, 0);
    expect(calls.some((c) => c.startsWith('drop'))).toBe(true);
    expect(feed.has(0, 0)).toBe(false);
    expect(feed.has(65, 0)).toBe(true);
  });
});

describe('TileFeed where there is no hint file', () => {
  it('works as before: says so once, never asks for a hint tile, has a tile with its own bytes', async () => {
    const { s, calls } = sink();
    const r = reader({ on: false });
    const feed = new TileFeed(s, r);
    await feed.load(8801, 5373);
    await feed.load(8802, 5373);
    expect(calls.filter((c) => c.startsWith('use'))).toEqual(['use false']);
    expect(calls.some((c) => c.startsWith('hints'))).toBe(false);
    expect(r.reads).toBe(0);
    expect(feed.has(8801, 5373) && feed.has(8802, 5373)).toBe(true);
  });
  it('works as before without any reader', async () => {
    const { s, calls } = sink();
    const feed = new TileFeed(s);
    await feed.load(1, 1);
    expect(calls).toEqual(['use false', 'add 1/1 none']);
    expect(feed.has(1, 1)).toBe(true);
  });
  it('does not ask again, or say a word, when the hint file is not there (no retry storm)', async () => {
    const { s } = sink();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {}), warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ready = vi.fn(async () => { throw new Error('no network'); });
    const feed = new TileFeed(s, reader({ ready }));
    for (let i = 0; i < 10; i++) await feed.load(i, 0);
    expect(ready).toHaveBeenCalledTimes(1);
    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    log.mockRestore(); warn.mockRestore();
  });
});
