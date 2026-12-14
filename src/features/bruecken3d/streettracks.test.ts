import { describe, expect, it } from 'vitest';
import type { LngLat } from './chains';
import { bridgeSamples } from './source';
import { isStreetTrack, offRoad, type RoadDeck } from './streettracks';
import { fixtureTiles } from './testkit';

const KX = 111_320 * Math.cos((52 * Math.PI) / 180), KY = 111_320;
/** metres east and north of 13, 52 */
const at = (x: number, y: number): LngLat => [13 + x / KX, 52 + y / KY];
const x = (p: LngLat) => (p[0] - 13) * KX;
const deck = (from: number, to: number, y = 0, layer = 1): RoadDeck => ({ line: [at(from, y), at(to, y)], half: 5.2, layer });

describe('isStreetTrack', () => {
  it('takes trams and light rail, no railway and no subway', () => {
    expect(isStreetTrack({ class: 'transit', subclass: 'tram' })).toBe(true);
    expect(isStreetTrack({ class: 'transit', subclass: 'light_rail' })).toBe(true);
    expect(isStreetTrack({ class: 'transit', subclass: 'subway' })).toBe(false);
    expect(isStreetTrack({ class: 'rail', subclass: 'rail' })).toBe(false);
  });
});

describe('offRoad', () => {
  const track = (from: number, to: number, y = 2.4) => [at(from, y), at(to, y)];
  it('leaves nothing of a track in the carriageway or just beside its edge', () => {
    expect(offRoad(track(0, 200), 1, [deck(0, 200)])).toEqual([]);
    expect(offRoad(track(0, 200, 5.5), 1, [deck(0, 200)])).toEqual([]);
    // the track's bridge way is a little longer than the road's
    expect(offRoad(track(-12, 210), 1, [deck(0, 200)])).toEqual([]);
    // a short bridge
    expect(offRoad(track(0, 12), 1, [deck(0, 12)])).toEqual([]);
  });
  it('leaves nothing of a track between two carriageways', () => {
    expect(offRoad(track(0, 140, 4.7), 1, [deck(0, 140, 0), deck(0, 140, 9.4)])).toEqual([]);
  });
  it('keeps a track off the road, on another layer, or where there is no road, as it is', () => {
    const line = track(0, 200, 9);
    expect(offRoad(line, 1, [deck(0, 200)])).toEqual([line]);
    expect(offRoad(track(0, 200), 2, [deck(0, 200)])).toEqual([track(0, 200)]);
    expect(offRoad(line, 1, [])).toEqual([line]);
  });
  it('keeps a track that only crosses a road whole', () => {
    const across: RoadDeck = { line: [at(50, -100), at(50, 100)], half: 5.2, layer: 1 };
    expect(offRoad(track(0, 100), 1, [across])).toEqual([track(0, 100)]);
  });
  it('cuts a track that runs on past the road where the road ends, the same from both ends', () => {
    const roads = [deck(0, 100)];
    const [rest, ...more] = offRoad(track(0, 300), 1, roads);
    expect(more).toHaveLength(0);
    expect(x(rest![0]!)).toBeGreaterThan(100);
    expect(x(rest![0]!)).toBeLessThan(112);
    expect(x(rest![1]!)).toBeCloseTo(300, 3);
    const back = offRoad(track(0, 300).reverse(), 1, roads)[0]!;
    expect(x(back[1]!)).toBeCloseTo(x(rest![0]!), 3);
  });
});

describe('bridges with tracks', () => {
  const feature = (props: Record<string, unknown>, y: number, to = 200) => ({ properties: { brunnel: 'bridge', layer: 1, ...props }, geometry: { type: 'LineString', coordinates: [at(0, y), at(to, y)] } });
  const BOX: [number, number, number, number] = [12.99, 51.99, 13.01, 52.01];
  const road = feature({ class: 'primary', oneway: 1 }, 0);
  const kinds = (...f: ReturnType<typeof feature>[]) => bridgeSamples(f, BOX).map((b) => b.kind).sort();
  it('builds no track bed for a tram on a road bridge, whatever order they come in', () => {
    const trams = [feature({ class: 'transit', subclass: 'tram' }, 2.4), feature({ class: 'transit', subclass: 'tram' }, 5.5)];
    expect(kinds(road, ...trams)).toEqual(['road']);
    expect(kinds(...trams, road)).toEqual(['road']);
  });
  it('keeps the deck of a tram bridge of its own, of a railway and of a subway', () => {
    expect(kinds(feature({ class: 'transit', subclass: 'tram' }, 0))).toEqual(['rail']);
    expect(kinds(road, feature({ class: 'transit', subclass: 'tram' }, 30))).toEqual(['rail', 'road']);
    expect(kinds(road, feature({ class: 'rail', subclass: 'rail' }, 2.4))).toEqual(['rail', 'road']);
    expect(kinds(road, feature({ class: 'transit', subclass: 'subway' }, 2.4))).toEqual(['rail', 'road']);
  });
  it('changes nothing but the trams in the tiles of Berlin-Mitte (the Stadtbahn keeps its decks)', () => {
    const all = fixtureTiles().flatMap((t) => t.data.bridges);
    const rails = (features: typeof all) => bridgeSamples(features, [13, 52, 14, 53]).filter((b) => b.kind === 'rail' && !b.tunnel).map((b) => JSON.stringify(b.line)).sort();
    const isTram = (f: (typeof all)[number]) => f.properties?.subclass === 'tram';
    const railways = rails(all.filter((f) => !isTram(f)));
    // the same railways without any road there
    expect(railways).toEqual(rails(all.filter((f) => f.properties?.class === 'rail' || (f.properties?.class === 'transit' && !isTram(f)))));
    expect(railways.length).toBeGreaterThan(10);
    const trams = rails(all.filter(isTram));
    const withTrams = rails(all);
    expect(trams.length).toBeGreaterThan(0);
    expect(withTrams.length).toBeLessThan(railways.length + trams.length);
    for (const r of railways) expect(withTrams).toContain(r);
  });
});
