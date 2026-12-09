import { describe, expect, it, vi } from 'vitest';
import { bboxAround, findPhoto, panoDeadEnd, parsePhotos, pickPhoto, searchRadius, type Photo } from './mapillary';

const AT: [number, number] = [13.4, 52.5];
const photo = (id: string, pano: boolean, dLng: number): Photo => ({ id, pano, at: [AT[0] + dLng, AT[1]], time: 0 });

describe('mapillary', () => {
  it('reads images and prefers the corrected position', () => {
    const got = parsePhotos({ data: [{ id: '1', is_pano: true, captured_at: 5, geometry: { coordinates: [1, 2] }, computed_geometry: { coordinates: [3, 4] } }, { id: '2' }] });
    expect(got).toEqual([{ id: '1', pano: true, at: [3, 4], time: 5 }]);
  });

  it('takes a panorama even when a 2D photo is closer', () => {
    expect(pickPhoto([photo('flat', false, 0), photo('far', true, 0.0004), photo('near', true, 0.0002)], AT, 'bevorzugt')?.id).toBe('near');
  });

  it('falls back to 2D only when allowed', () => {
    const flat = [photo('flat', false, 0.0001)];
    expect(pickPhoto(flat, AT, 'bevorzugt')?.id).toBe('flat');
    expect(pickPhoto(flat, AT, 'nur360')).toBeNull();
  });

  it('asks for panoramas first and for the rest only without one', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(url);
      const data = url.includes('is_pano=true') ? [] : [{ id: '7', is_pano: false, geometry: { coordinates: AT } }];
      return { ok: true, json: async () => ({ data }) };
    });
    expect((await findPhoto('t', AT, 30, 'bevorzugt'))?.id).toBe('7');
    expect(calls).toHaveLength(2);
    expect(await findPhoto('t', AT, 30, 'nur360')).toBeNull();
    expect(calls).toHaveLength(3);
    expect(calls.join()).not.toContain('access_token');
    vi.unstubAllGlobals();
  });

  it('keeps the search small', () => {
    const [w, s, e, n] = bboxAround(AT, searchRadius(11, AT[1]));
    expect((e - w) * (n - s)).toBeLessThan(0.01);
    expect(searchRadius(11, 52.5)).toBe(60);
    expect(searchRadius(19, 52.5)).toBe(20);
  });

  it('lets 2D photos in at the end of the 360° coverage', () => {
    const edges = (n: number, cached = true) => ({ cached, edges: Array.from({ length: n }) });
    expect(panoDeadEnd(edges(1), edges(0))).toBe(true);
    expect(panoDeadEnd(edges(2), edges(0))).toBe(false);
    expect(panoDeadEnd(edges(1), edges(3))).toBe(false);
    expect(panoDeadEnd(edges(0, false), edges(0))).toBe(false);
  });
});
