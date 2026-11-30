import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Map as MlMap } from 'maplibre-gl';
import type { TrackObject } from '../../render/tracks';
import { parseRetryAfter } from '../http';
import { preferFirst } from './adsbview';

const t = (id: string, lng: number): TrackObject => ({ id, lng, lat: 0, props: {} }) as unknown as TrackObject;

describe('preferFirst', () => {
  it('keeps all of the primary list and adds the others by id', () => {
    const out = preferFirst([t('a', 1), t('b', 1)], [t('b', 2), t('c', 2)]);
    expect(out.map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(out.find((x) => x.id === 'b')!.lng).toBe(1);
  });
  it('does not change its inputs and copes with empty lists', () => {
    const a = [t('a', 1)];
    expect(preferFirst([], a)).toEqual(a);
    expect(preferFirst(a, [])).toEqual(a);
    expect(preferFirst(a, [t('a', 9)])).toHaveLength(1);
    expect(a).toHaveLength(1);
  });
});

/** The part of the map the loader uses: a view of 0.6° × 0.3° around Frankfurt. */
function fakeMap() {
  const on = new Map<string, () => void>();
  let shift = 0;
  return {
    ml: {
      getZoom: () => 10,
      getBounds: () => ({ getWest: () => 8.31 + shift, getSouth: () => 49.91 + shift, getEast: () => 8.91 + shift, getNorth: () => 50.21 + shift }),
      on: (type: string, f: () => void) => on.set(type, f),
      off: (type: string) => on.delete(type),
    } as unknown as MlMap,
    move(by: number) { shift += by; on.get('moveend')?.(); },
  };
}
const answer = () => new Response(JSON.stringify({ now: Date.now(), ac: [{ hex: '3c6659', lat: 50, lon: 8.6, seen_pos: 1 }] }));
const limited = (retryAfter?: string) => new Response('', { status: 429, headers: retryAfter ? { 'Retry-After': retryAfter } : {} });

describe('aircraft detail loader', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let view: typeof import('./adsbview');
  beforeEach(async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 10, 30, 12) });
    vi.stubGlobal('document', { hidden: false, addEventListener() {}, removeEventListener() {} });
    fetchMock = vi.fn(async () => answer());
    vi.stubGlobal('fetch', fetchMock);
    vi.resetModules(); // the pause is shared by the whole module
    view = await import('./adsbview');
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  const open = async () => {
    const map = fakeMap();
    const feed = view.circleFeed({ ml: map.ml, minZoom: 4, maxCircles: 6, pollMs: view.DETAIL_POLL_MS });
    await vi.advanceTimersByTimeAsync(0);
    return { map, feed };
  };

  it('asks adsb.lol every 15 s, and not again for a small move in between', async () => {
    const { map, feed } = await open();
    expect(feed.data.value).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(decodeURIComponent(String(fetchMock.mock.calls[0]![0]))).toContain('https://api.adsb.lol/v2/point/');
    map.move(0.01);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    map.move(3);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    feed.dispose();
  });

  it('pauses on 429, asks no other source, drops old positions and goes on afterwards', async () => {
    const { map, feed } = await open();
    fetchMock.mockImplementation(async () => limited('600'));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(feed.error.value).toMatch(/Anfragelimit von adsb\.lol/);
    expect(feed.data.value).toHaveLength(1); // still fresh
    map.move(3);
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(feed.data.value).toBeUndefined(); // the overview takes over
    expect(feed.state.value).toBe('error');
    fetchMock.mockImplementation(async () => answer());
    await vi.advanceTimersByTimeAsync(8 * 60_000);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(2);
    expect(feed.data.value).toHaveLength(1);
    expect(feed.error.value).toBeUndefined();
    feed.dispose();
  });

  it('keeps the pause between one minute and half an hour', () => {
    expect(view.pauseFor(undefined)).toBe(5 * 60_000);
    expect(view.pauseFor(1000)).toBe(60_000);
    expect(view.pauseFor(20 * 3_600_000)).toBe(30 * 60_000);
  });
});

describe('parseRetryAfter', () => {
  it('reads seconds and dates', () => {
    const now = Date.UTC(2026, 10, 30);
    expect(parseRetryAfter('120', now)).toBe(120_000);
    expect(parseRetryAfter(new Date(now + 5000).toUTCString(), now)).toBe(5000);
    expect(parseRetryAfter(new Date(now - 5000).toUTCString(), now)).toBe(0);
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter('soon')).toBeUndefined();
  });
});
