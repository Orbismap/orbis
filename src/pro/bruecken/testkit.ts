// The fixtures of `fixtures/` for tests of the solver: the elevation tiles of Berlin-Mitte around the Liebknechtbrücke (the ground of a build, as
// the runner reads it), and the bridge pieces the base publishes there (a dump of its source, see fixtures/README.md).
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { BridgeSample } from '../../ext/types';
import { StableGround, type TileReader } from './ground';
import { M_PER_DEG, localFrame, solveBridges, type GroundAt } from './scene';

const read = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));

/** the zoom-14 tiles of the fixtures: the one the Liebknechtbrücke lies in (the middle one) and its eight neighbours */
const FIXTURE_TILES: readonly (readonly [number, number])[] = [8800, 8801, 8802].flatMap((x) => [5372, 5373, 5374].map((y) => [x, y] as const));
/** the Liebknechtbrücke over the Spree, [lng, lat] */
export const LIEBKNECHT: [number, number] = [13.4026, 52.5191];

/** the elevation tiles of the fixtures (centimetres in Int16 files); a tile that is not among them cannot be read, as offline */
const fixtureElevation: TileReader = async (z, x, y) => {
  if (z !== 14 || !FIXTURE_TILES.some(([fx, fy]) => fx === x && fy === y)) throw new Error(`no fixture for elevation tile ${z}/${x}/${y}`);
  const b = gunzipSync(read(`${x}-${y}.dem.gz`));
  const cm = new Int16Array(b.buffer, b.byteOffset, b.length / 2);
  const px = new Float32Array(cm.length);
  for (let i = 0; i < px.length; i++) px[i] = cm[i]! / 100;
  return { z, x, y, px };
};

/** the ground of the fixtures as the runner offers it to a build: a reader in local metres around the origin it is asked for */
export async function fixtureGround(): Promise<GroundAt> {
  const ground = new StableGround(fixtureElevation);
  await ground.load(FIXTURE_TILES);
  return (origin) => {
    const at = ground.localReader(origin[0], origin[1], localFrame(origin).kx, M_PER_DEG);
    return (x, y) => at(x, y) ?? NaN;
  };
}

/** the pieces of the Liebknechtbrücke as the base publishes them: both carriageways, the sidewalks, with what is under them */
export function liebknechtSamples(): BridgeSample[] {
  return JSON.parse(read('liebknecht-samples.json').toString()) as BridgeSample[];
}

/** what the solver made of a bridge: the height of the deck's top at every point, the places of its piers (m along it) */
export interface Solved { z: number[]; piers: number[] }

/** the bridges solved as the build does (nothing taken from the cache unless it is there), in the frame of `origin`, by the geometry of each piece */
export function solveAll(items: readonly BridgeSample[], groundAt: GroundAt, origin: [number, number], cache = false): Map<string, Solved> {
  const { pieces, stations } = solveBridges(items, origin, groundAt, cache);
  return new Map(pieces.map((pc, k) => [`${pc.b.kind}${pc.b.layer}:${JSON.stringify(pc.b.line)}`, { z: pc.z, piers: stations[k]! }]));
}
