// The fixtures of `fixtures/` for tests: the vector tiles of Berlin-Mitte around the Liebknechtbrücke, read the way the app reads them.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { BridgeSample } from '../../ext/types';
import type { Box } from '../../map/view-reach';
import { bridgesOfTiles, type LoadedTile } from './source';
import { decodeHints, NO_HINTS } from './hints';
import { decodeTile } from './tiles';

/** the zoom-14 tiles of the fixtures: the one the Liebknechtbrücke lies in (the middle one) and its eight neighbours */
export const FIXTURE_TILES: readonly (readonly [number, number])[] = [8800, 8801, 8802].flatMap((x) => [5372, 5373, 5374].map((y) => [x, y] as const));
/** the Liebknechtbrücke over the Spree, [lng, lat] */
export const LIEBKNECHT: [number, number] = [13.4026, 52.5191];

/** the area the 3x3 tiles cover */
export const FIXTURE_BOX: Box = (() => {
  const corner = (x: number, y: number): [number, number] => [(x / 2 ** 14) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** 14))) * 180) / Math.PI];
  const [w, n] = corner(8800, 5372), [e, s] = corner(8803, 5375);
  return [w, s, e, n];
})();

/**
 * the vector tiles of the fixtures as the app decodes them (the middle one fifth). `hints`: 'off' without hint tiles (as before there were any), 'absent'
 * with hint tiles that hold nothing (the hint file is there, this place has none), 'on' each with its hint tile (`fixtures/hints/`)
 */
export function fixtureTiles(hints: 'off' | 'absent' | 'on' = 'off'): LoadedTile[] {
  return FIXTURE_TILES.map(([x, y]) => {
    const tile: LoadedTile = { x, y, data: decodeTile(gunzipSync(readFileSync(new URL(`./fixtures/${x}-${y}.pbf.gz`, import.meta.url))), x, y) };
    if (hints === 'absent') tile.hints = NO_HINTS;
    if (hints === 'on') tile.hints = decodeHints(new Uint8Array(gunzipSync(readFileSync(new URL(`./fixtures/hints/${x}-${y}.pbf.gz`, import.meta.url)))), x, y);
    return tile;
  });
}

/** the distance (m) from a place to the nearest point of a bridge's line */
export function distanceTo(b: Pick<BridgeSample, 'line'>, at: readonly [number, number]): number {
  const kx = 111_320 * Math.cos((at[1] * Math.PI) / 180), ky = 111_320;
  let best = Infinity;
  for (let i = 1; i < b.line.length; i++) {
    const [ax, ay] = [(b.line[i - 1]![0] - at[0]) * kx, (b.line[i - 1]![1] - at[1]) * ky], [bx, by] = [(b.line[i]![0] - at[0]) * kx, (b.line[i]![1] - at[1]) * ky];
    const [dx, dy] = [bx - ax, by - ay], l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(ax + dx * t, ay + dy * t));
  }
  return best;
}

/** the pieces of the Liebknechtbrücke (both carriageways, the sidewalks) as the source publishes them for some tiles and a view */
export function liebknecht(tiles: readonly LoadedTile[], box: Box, near = 120): BridgeSample[] {
  return bridgesOfTiles(tiles, box).shown.filter((b) => !b.tunnel && distanceTo(b, LIEBKNECHT) < near);
}
