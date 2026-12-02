// The same bridge published, whatever the view and the tiles: a group is published whole, from the tiles it stands on, and what is published of it
// (the lines, the headroom under it, the ends on the ground, the ramps' roads) depends on nothing else. Runs the real source on the fixtures of
// Berlin's Liebknechtbrücke (testkit.ts). Its solving, from what is published here, is tested in `pro/bruecken/determinism.test.ts`.
import { writeFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { BridgeSample } from '../../ext/types';
import type { Box } from '../../map/view-reach';
import { memberKey } from './groups';
import { bridgesOfTiles, type LoadedTile } from './source';
import { distanceTo, FIXTURE_BOX, fixtureTiles, LIEBKNECHT, liebknecht } from './testkit';

/** the box around the whole fixture area, a screen around the bridge, and a tight one around it */
const ALL: Box = FIXTURE_BOX;
const VIEW: Box = [LIEBKNECHT[0] - 0.008, LIEBKNECHT[1] - 0.005, LIEBKNECHT[0] + 0.008, LIEBKNECHT[1] + 0.005];
const TIGHT: Box = [LIEBKNECHT[0] - 0.0004, LIEBKNECHT[1] - 0.0003, LIEBKNECHT[0] + 0.0004, LIEBKNECHT[1] + 0.0003];

let tiles: LoadedTile[];
beforeAll(() => { tiles = fixtureTiles(); });

const shuffled = <T>(list: readonly T[], seed: number) => { const a = list.slice(); let s = seed; for (let i = a.length - 1; i > 0; i--) { s = (s * 1103515245 + 12345) & 0x7fffffff; const j = s % (i + 1); [a[i], a[j]] = [a[j]!, a[i]!]; } return a; };
/** the samples as the solver gets them, in the order of their keys */
const canon = (list: readonly BridgeSample[]) => list.slice().sort((a, b) => (memberKey(a) < memberKey(b) ? -1 : 1));

describe('the Liebknechtbrücke as published', () => {
  const reference = () => canon(liebknecht(tiles, TIGHT));

  it('has both carriageways, the sidewalks and one group', () => {
    const ref = reference();
    expect(ref.some((b) => b.kind === 'road')).toBe(true);
    expect(ref.some((b) => b.kind === 'path')).toBe(true);
    expect(new Set(ref.map((b) => b.group)).size).toBe(1);
    expect(ref.every((b) => b.group !== '')).toBe(true);
    // what the solver needs of the ground: the ends, and what is under the deck (the Spree)
    expect(ref.some((b) => b.grounded.some(Boolean))).toBe(true);
    expect(ref.some((b) => b.needs.length > 0)).toBe(true);
    // the dump the solver's test reads (`WRITE_SAMPLES=1 pnpm exec vitest run src/features/bruecken3d/determinism.test.ts`)
    if (process.env.WRITE_SAMPLES) writeFileSync(new URL('../../pro/bruecken/fixtures/liebknecht-samples.json', import.meta.url), `${JSON.stringify(ref)}\n`);
  });
  describe('whatever order the tiles come in', () => {
    for (const [name, order] of [['reversed', tiles0().reverse()], ['shuffled 1', shuffled(tiles0(), 1)], ['shuffled 2', shuffled(tiles0(), 2)], ['shuffled 3', shuffled(tiles0(), 3)]] as const) {
      it(`${name}, tight box`, () => expect(canon(liebknecht(order.map((i) => tiles[i]!), TIGHT))).toEqual(reference()));
      it(`${name}, the whole area`, () => expect(canon(liebknecht(order.map((i) => tiles[i]!), ALL))).toEqual(reference()));
    }
  });
  describe('whatever the view box', () => {
    it('a screen around the bridge', () => expect(canon(liebknecht(tiles, VIEW))).toEqual(reference()));
    it('the whole area', () => expect(canon(liebknecht(tiles, ALL))).toEqual(reference()));
  });
  describe('whichever other tiles are there', () => {
    // the group stands on the middle tile and the one east of it
    const own = () => [tiles[4]!, tiles[7]!];
    it('is the same from the two tiles it stands on alone', () => expect(canon(liebknecht(own(), TIGHT))).toEqual(reference()));
    it('is not published, and its tiles are asked for, while one of them is missing', () => {
      const r = bridgesOfTiles([tiles[4]!], TIGHT);
      expect(r.shown.some((b) => distanceTo(b, LIEBKNECHT) < 120)).toBe(false);
      expect(r.more).toContainEqual([tiles[7]!.x, tiles[7]!.y]);
    });
    it('is not published from tiles of the corner, with the middle one missing', () => {
      expect(liebknecht(tiles.filter((t) => t !== tiles[4]), TIGHT)).toEqual([]);
    });
  });
  it('is the same whatever else is in view: every group of the area is published whole or not at all', () => {
    const r = bridgesOfTiles(tiles, ALL);
    const seen = new Map<string, number>();
    for (const b of r.shown) seen.set(b.group, (seen.get(b.group) ?? 0) + 1);
    // the same count of members as in a tight view around any of them
    for (const [group, count] of [...seen].slice(0, 12)) {
      const one = r.shown.find((b) => b.group === group)!;
      const [x, y] = one.line[0]!;
      const alone = bridgesOfTiles(tiles, [x - 1e-5, y - 1e-5, x + 1e-5, y + 1e-5]).shown.filter((b) => b.group === group);
      expect(alone).toHaveLength(count);
    }
  });
});

function tiles0() { return [0, 1, 2, 3, 4, 5, 6, 7, 8]; }
