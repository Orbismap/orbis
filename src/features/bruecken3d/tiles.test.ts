import { describe, expect, it } from 'vitest';
import { tileOf } from '../../data/tilePoints';
import { bridgesOfTiles } from './source';
import { tileBeyond, tilesCovering, TILE_ZOOM, type Feature, type TileData } from './tiles';

const N = 2 ** TILE_ZOOM;
/** the longitude of the west edge of tile column x */
const west = (x: number) => (x / N) * 360 - 180;
const LAT = 37.82;
const [X, Y] = tileOf(-122.4785, LAT, TILE_ZOOM);
const feature = (props: Record<string, unknown>, coordinates: number[][]): Feature => ({ properties: props, geometry: { type: 'LineString', coordinates } });
const empty = (): TileData => ({ bridges: [], ground: [], water: [], waterway: [] });

describe('tileBeyond', () => {
  it('is the tile a bridge runs on into, for an end cut off at a tile edge', () => {
    // the end lies just beyond the west edge of tile X (in its buffer), the bridge runs west
    const p: [number, number] = [west(X) - 0.0002, LAT], q: [number, number] = [west(X) + 0.003, LAT];
    expect(tileBeyond(p, q)).toEqual([X - 1, tileOf(p[0], LAT, TILE_ZOOM)[1]]);
    expect(tileBeyond([west(X) + 0.0002, LAT], [west(X) + 0.003, LAT])).toEqual([X - 1, Y]);
  });
  it('is null for an end in the middle of a tile: the bridge really ends there', () => {
    expect(tileBeyond([west(X) + 0.01, LAT], [west(X) + 0.012, LAT])).toBeNull();
  });
});

describe('tilesCovering', () => {
  it('covers a box, and keeps the middle ones when it would be too many', () => {
    expect(tilesCovering([-122.49, 37.81, -122.47, 37.83])).toContainEqual([X, Y]);
    const wide = tilesCovering([-123, 37, -121, 39], 10);
    expect(wide).toHaveLength(10);
  });
});

describe('bridgesOfTiles', () => {
  const box: [number, number, number, number] = [west(X), 37.8, west(X) + 0.02, 37.84];
  const bridge = (a: number, b: number) => feature({ class: 'motorway', brunnel: 'bridge', layer: 1 }, [[a, LAT], [(a + b) / 2, LAT], [b, LAT]]);

  it('asks for the tile beyond a bridge that is cut off at a tile edge', () => {
    const tile = empty();
    tile.bridges.push(bridge(west(X) - 0.0002, west(X) + 0.01));
    const r = bridgesOfTiles([tile], box);
    expect(r.shown).toHaveLength(1);
    expect(r.more).toContainEqual([X - 1, Y]);
  });
  it('asks for nothing once the bridge meets the road on the ground, and not for a bridge that ends in the middle of a tile', () => {
    const tile = empty();
    tile.bridges.push(bridge(west(X) + 0.004, west(X) + 0.01));
    tile.ground.push(feature({ class: 'motorway' }, [[west(X) + 0.01, LAT], [west(X) + 0.012, LAT]]));
    expect(bridgesOfTiles([tile], box).more).toEqual([]);
  });
  it('joins the halves of a bridge that two tiles hold into one', () => {
    const a = empty(), b = empty();
    const mid = west(X);
    a.bridges.push(feature({ class: 'motorway', brunnel: 'bridge', layer: 1 }, [[mid - 0.0002, LAT], [mid + 0.005, LAT]]));
    b.bridges.push(feature({ class: 'motorway', brunnel: 'bridge', layer: 1 }, [[mid - 0.005, LAT], [mid - 0.0002, LAT]]));
    const r = bridgesOfTiles([a, b], box);
    expect(r.shown).toHaveLength(1);
    expect(r.shown[0]!.line).toHaveLength(3);
  });
});
