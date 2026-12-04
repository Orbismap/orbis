import { readFileSync } from 'node:fs';
import type { Feature, FeatureCollection } from 'geojson';
import { describe, expect, it } from 'vitest';
import type { LngLat } from '../../core/geo';
import { buildIndoor, focusVenue } from './build';
import { MAX_TILES } from './measures';
import { IndoorSource, joinTiles, tilesFor } from './source';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/berlin-hbf.json', import.meta.url), 'utf8')) as FeatureCollection;
const station = buildIndoor(fixture);

const box = (x: number, y: number, w: number) => [[x, y], [x + w, y], [x + w, y + w], [x, y + w], [x, y]];
const room = (id: number, x: number, y: number): Feature => ({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [box(x, y, 0.0001)] }, properties: { '@type': 'way', '@id': id, indoor: 'room', level: '0' } });

describe('venue in view', () => {
  it('is the group of areas under the place, and the same plan comes out of it', () => {
    const focus = focusVenue(fixture, station.center)!;
    expect(focus).not.toBeNull();
    const model = buildIndoor(fixture, focus.seed);
    expect(model.stats).toEqual(station.stats);
    expect(model.levels).toEqual(station.levels);
  });
  it('takes the nearer of two, needs three areas and a place within reach', () => {
    const two = { type: 'FeatureCollection' as const, features: [room(1, 8, 50), room(2, 8.0001, 50), room(3, 8.0002, 50), room(4, 8.01, 50), room(5, 8.0101, 50), room(6, 8.0102, 50), room(7, 8.02, 50), room(8, 8.0201, 50)] };
    expect(focusVenue(two, [8.0001, 50.00005])).toMatchObject({ seed: 'way/1', size: 3 });
    const east = focusVenue(two, [8.0101, 50.00005])!;
    expect(east).toMatchObject({ seed: 'way/4', size: 3 });
    expect(buildIndoor(two, east.seed).center[0]).toBeCloseTo(8.0101, 3);
    expect(focusVenue(two, [8.0201, 50.00005])).toBeNull();
    expect(focusVenue(two, [8.005, 50])).toBeNull();
  });
});

describe('indoor source', () => {
  it('covers a box with its tiles and keeps each object once', () => {
    const tiles = tilesFor([...station.center, ...station.center] as [number, number, number, number], 350);
    expect(tiles.length).toBeGreaterThanOrEqual(2);
    expect(tiles.length).toBeLessThanOrEqual(9);
    expect(joinTiles([[room(1, 8, 50)], [room(1, 8, 50), room(2, 8, 50)]]).features).toHaveLength(2);
  });
  it('reads no further than the venue reaches and says when nothing is there', async () => {
    const asked: string[] = [];
    const source = new IndoorSource(async (x, y) => { asked.push(`${x}/${y}`); return null; });
    const at: LngLat = [8, 50];
    // nothing at the first look is what it already had: nothing
    expect(await source.look(at)).toEqual({ same: true });
    expect(asked.length).toBeLessThanOrEqual(MAX_TILES);
    expect(source.scene('', 0)).toBeNull();
    expect(source.warm()).toBe(false);
  });
});
