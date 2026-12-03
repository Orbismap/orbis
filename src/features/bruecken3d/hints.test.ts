import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../data/osmfiles', () => ({ osmFiles: vi.fn() }));
import { osmFiles } from '../../data/osmfiles';
import { decodeHints, hintReader, resetHintReader } from './hints';

const tile = (x: number, y: number) => decodeHints(new Uint8Array(gunzipSync(readFileSync(new URL(`./fixtures/hints/${x}-${y}.pbf.gz`, import.meta.url)))), x, y);

describe('decodeHints', () => {
  const t = tile(8801, 5373);
  it('reads the outlines of bridges with their tags and the tile they come from', () => {
    expect(t.areas).toHaveLength(18);
    expect(t.areas[0]).toMatchObject({ key: 'w195092598', height: 8, structure: 'arch', layer: 1, tile: [8801, 5373] });
    expect(t.areas[0]!.ring.length).toBeGreaterThanOrEqual(4);
    expect(t.areas.find((a) => a.key === 'w339201206')).toMatchObject({ structure: 'beam', layer: 2 });
  });
  it('reads the bridge ways and the steps (a handrail "yes" is on both sides)', () => {
    expect(t.lines).toHaveLength(1);
    expect(t.lines[0]).toMatchObject({ structure: 'suspension', layer: 1 });
    expect(t.steps).toHaveLength(204);
    expect(t.steps[0]).toMatchObject({ stepCount: 13, incline: 'down', handrail: 'both' });
    expect(t.steps.find((s) => s.handrail === 'both' && s.stepCount === 4)).toBeDefined();
  });
  it('has no field that is undefined: a tile that went through a worker is the same as one that did not', () => {
    expect(JSON.parse(JSON.stringify(t))).toEqual(t);
  });
});

describe('hintReader', () => {
  afterEach(() => { resetHintReader(); vi.unstubAllGlobals(); vi.mocked(osmFiles).mockReset(); });

  it('says there are no hint tiles when meta.json lists no such file, once, and asks the network for nothing', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    vi.mocked(osmFiles).mockResolvedValue({ roofs: 'roofs-2026-11-18.pmtiles' });
    const r = hintReader();
    expect(await r.ready()).toBe(false);
    expect(await r.ready()).toBe(false);
    expect(await r.read(8801, 5373)).toBeNull();
    expect(hintReader()).toBe(r);
    expect(osmFiles).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('says so too when the file cannot be read (404, offline), after one try, quietly', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 404 }));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {}), warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', fetch);
    vi.mocked(osmFiles).mockResolvedValue({ brunnel: 'brunnel-2026-12-03.pmtiles' });
    const r = hintReader();
    expect(await r.ready()).toBe(false);
    const tries = fetch.mock.calls.length;
    expect(tries).toBeGreaterThan(0);
    for (let i = 0; i < 5; i++) { expect(await r.ready()).toBe(false); expect(await r.read(1, 2)).toBeNull(); }
    expect(fetch.mock.calls.length).toBe(tries);
    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    log.mockRestore(); warn.mockRestore();
  });
  it('says so when the network fails altogether', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    vi.mocked(osmFiles).mockResolvedValue({ brunnel: 'brunnel-2026-12-03.pmtiles' });
    expect(await hintReader().ready()).toBe(false);
  });
  it('takes the address of `?brunnel=` in development, and then does not ask for meta.json', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('location', { search: '?brunnel=https://example.test/own.pmtiles' });
    await hintReader().ready();
    expect(fetch.mock.calls.some((c) => String((c as unknown[])[0]).startsWith('https://example.test/own.pmtiles'))).toBe(true);
    expect(osmFiles).not.toHaveBeenCalled();
  });
});
