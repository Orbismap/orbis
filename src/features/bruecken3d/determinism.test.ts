// The same bridge published, whatever the view and the tiles: a group is published whole, from the tiles it stands on, and what is published of it
// (the lines, the headroom under it, the ends on the ground, the ramps' roads) depends on nothing else. Runs the real source on the fixtures of
// Berlin's Liebknechtbrücke (testkit.ts). Its solving, from what is published here, is tested in `pro/bruecken/determinism.test.ts`.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import type { BridgeSample } from '../../ext/types';
import type { Box } from '../../map/view-reach';
import { BridgeIndex } from './bridge-index';
import type { MultiPolygon } from './footprint';
import { memberKey } from './groups';
import { bridgeLook, bridgesOfTiles, type LoadedTile } from './source';
import { distanceTo, FIXTURE_BOX, FIXTURE_TILES, fixtureTiles, LIEBKNECHT, liebknecht } from './testkit';

/** the box around the whole fixture area, a screen around the bridge, and a tight one around it */
const ALL: Box = FIXTURE_BOX;
const VIEW: Box = [LIEBKNECHT[0] - 0.008, LIEBKNECHT[1] - 0.005, LIEBKNECHT[0] + 0.008, LIEBKNECHT[1] + 0.005];
const TIGHT: Box = [LIEBKNECHT[0] - 0.0004, LIEBKNECHT[1] - 0.0003, LIEBKNECHT[0] + 0.0004, LIEBKNECHT[1] + 0.0003];

let tiles: LoadedTile[];
let hinted: LoadedTile[];
beforeAll(() => { tiles = fixtureTiles(); hinted = fixtureTiles('on'); });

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
    if (process.env.WRITE_SAMPLES) {
      writeFileSync(new URL('../../pro/bruecken/fixtures/liebknecht-samples.json', import.meta.url), `${JSON.stringify(ref)}\n`);
      writeFileSync(new URL('../../pro/bruecken/fixtures/liebknecht-samples-hinted.json', import.meta.url), `${JSON.stringify(canon(liebknecht(hinted, TIGHT)))}\n`);
    }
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

const bytes = (path: string) => new Uint8Array(gunzipSync(readFileSync(new URL(`./fixtures/${path}.pbf.gz`, import.meta.url))));
/** an index that is given the vector tiles and the hint tiles each in an order of its own (the hint file is there) */
function indexOf(bridgeOrder: readonly number[], hintOrder: readonly number[], hintsMissing: readonly number[] = []): BridgeIndex {
  const index = new BridgeIndex();
  index.useHints(true);
  for (const i of bridgeOrder) index.add(FIXTURE_TILES[i]![0], FIXTURE_TILES[i]![1], bytes(`${FIXTURE_TILES[i]![0]}-${FIXTURE_TILES[i]![1]}`));
  for (const i of hintOrder) if (!hintsMissing.includes(i)) index.addHints(FIXTURE_TILES[i]![0], FIXTURE_TILES[i]![1], bytes(`hints/${FIXTURE_TILES[i]![0]}-${FIXTURE_TILES[i]![1]}`));
  return index;
}
const near = (index: BridgeIndex, box: Box) => canon(index.scan(box).shown.filter((b) => !b.tunnel && distanceTo(b, LIEBKNECHT) < 120));

describe('the Liebknechtbrücke with the hint tiles', () => {
  const reference = () => canon(liebknecht(hinted, TIGHT));
  const without = () => JSON.parse(readFileSync(new URL('../../pro/bruecken/fixtures/liebknecht-samples.json', import.meta.url)).toString()) as BridgeSample[];

  it('has the outline of the structure, its structure, in one group', () => {
    const ref = reference();
    const under = ref.filter((b) => b.hints?.outline);
    expect(under.length).toBeGreaterThanOrEqual(4);
    expect(new Set(under.map((b) => b.hints!.outline!.id))).toEqual(new Set(['w339201206']));
    expect(under.every((b) => b.hints!.structure === 'beam')).toBe(true);
    expect(new Set(ref.map((b) => b.group)).size).toBe(1);
  });
  it('is what it was without hint tiles where there are none: no hint tiles at all, or hint tiles that hold nothing', () => {
    expect(canon(liebknecht(tiles, TIGHT))).toEqual(without());
    expect(canon(liebknecht(fixtureTiles('absent'), TIGHT))).toEqual(without());
    expect(Object.keys(canon(liebknecht(tiles, TIGHT))[0]!)).not.toContain('hints');
  });
  it('is the same without the hints in every other respect (the hints only add)', () => {
    const strip = (list: readonly BridgeSample[]) => list.map((x) => ({ ...x, hints: undefined, group: '' }));
    expect(strip(canon(liebknecht(hinted, TIGHT)))).toEqual(strip(without()));
  });
  describe('whatever order the tiles and their hint tiles come in', () => {
    for (const [name, a, b] of [['both reversed', tiles0().reverse(), tiles0().reverse()], ['shuffled 1', shuffled(tiles0(), 1), shuffled(tiles0(), 7)], ['shuffled 2', shuffled(tiles0(), 2), shuffled(tiles0(), 8)], ['hints first-ish', tiles0(), tiles0().reverse()]] as const) {
      it(`${name}, tight box`, () => expect(near(indexOf(a, b), TIGHT)).toEqual(reference()));
      it(`${name}, the whole area`, () => expect(near(indexOf(a, b), ALL)).toEqual(reference()));
    }
    it('a screen around the bridge', () => expect(near(indexOf(tiles0(), shuffled(tiles0(), 3)), VIEW)).toEqual(reference()));
  });
  describe('while a hint tile is missing', () => {
    it('does not publish the bridge, and asks for the tile again, as for a vector tile', () => {
      // the east tile of the group has no hint tile yet: the group is not whole
      const east = FIXTURE_TILES.findIndex(([x, y]) => x === 8802 && y === 5373);
      const index = indexOf(tiles0(), tiles0(), [east]);
      expect(near(index, TIGHT)).toEqual([]);
      expect(index.scan(TIGHT).more).toContainEqual([8802, 5373]);
      index.addHints(8802, 5373, bytes('hints/8802-5373'));
      expect(near(index, TIGHT)).toEqual(reference());
    });
    it('solves the group again with the hints when a hint tile that was taken as none (a failed read) comes late: the same keys of tiles, other groups', () => {
      const index = indexOf(tiles0(), tiles0());
      for (const [x, y] of FIXTURE_TILES) index.addHints(x, y, null);
      const bare = near(index, TIGHT);
      expect(bare.some((b) => b.hints?.outline)).toBe(false);
      for (const [x, y] of FIXTURE_TILES) index.addHints(x, y, bytes(`hints/${x}-${y}`));
      expect(near(index, TIGHT)).toEqual(reference());
    });
    it('does not depend on a hint tile far from the group', () => {
      const corner = FIXTURE_TILES.findIndex(([x, y]) => x === 8800 && y === 5372);
      expect(near(indexOf(tiles0(), tiles0(), [corner]), TIGHT)).toEqual(reference());
    });
    it('takes a hint tile that is none (null) as one without hints', () => {
      const index = indexOf(tiles0(), tiles0());
      for (const [x, y] of FIXTURE_TILES) index.addHints(x, y, null);
      expect(near(index, TIGHT)).toEqual(without().filter((b) => !b.tunnel));
    });
  });
});

/** whether a place lies in a ring (ray casting) */
const inRing = (ring: number[][], [x = 0, y = 0]: number[]) => {
  let r = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if (ring[i]![1]! > y !== ring[j]![1]! > y && x < ((ring[j]![0]! - ring[i]![0]!) * (y - ring[i]![1]!)) / (ring[j]![1]! - ring[i]![1]!) + ring[i]![0]!) r = !r;
  return r;
};
const inFootprint = (f: MultiPolygon | null, p: number[]) => !!f?.some((poly) => inRing(poly[0]!, p));
/** the points of the modelled bridge lines of the tiles (a MapLibre `within` holds a line that lies wholly inside; here: every vertex does) */
const flatBridges = (list: readonly LoadedTile[]) => list.flatMap((t) => t.data.bridges).filter((f) => f.properties?.brunnel === 'bridge' && bridgeLook(f.properties))
  .flatMap((f) => (f.geometry.type === 'LineString' ? [f.geometry.coordinates as number[][]] : f.geometry.type === 'MultiLineString' ? (f.geometry.coordinates as number[][][]) : []));

describe('the flat bridges that a deck replaces (`within` the footprint)', () => {
  it('every flat line of a published bridge lies inside the footprint', () => {
    const r = bridgesOfTiles(tiles, ALL);
    let checked = 0;
    for (const line of flatBridges(tiles)) {
      // a line of a published bridge: it starts on one of the published lines
      if (!r.shown.some((b) => distanceTo(b, line[0] as [number, number]) < 0.5)) continue;
      checked++;
      for (const p of line) expect(inFootprint(r.footprint, p), `${p}`).toBe(true);
    }
    expect(checked).toBeGreaterThan(50);
  });
  it('the flat lines of a bridge that is not published stay outside it', () => {
    // the middle tile alone: the Liebknechtbrücke waits for its eastern tile, the bridges whose tiles are whole are published
    const r = bridgesOfTiles([tiles[4]!], ALL);
    expect(r.footprint).not.toBeNull();
    expect(r.shown.some((b) => distanceTo(b, LIEBKNECHT) < 120)).toBe(false);
    const near = flatBridges([tiles[4]!]).filter((line) => line.some((p) => distanceTo({ line: [[p[0]!, p[1]!], [p[0]!, p[1]!]] }, LIEBKNECHT) < 60));
    expect(near.length).toBeGreaterThan(0);
    for (const line of near) expect(line.every((p) => inFootprint(r.footprint, p))).toBe(false);
  });
});
