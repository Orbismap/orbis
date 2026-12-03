import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { BridgeIndex } from './bridge-index';
import { bridgesOfTiles } from './source';
import { FIXTURE_BOX, FIXTURE_TILES, fixtureTiles, LIEBKNECHT } from './testkit';

const bytes = (x: number, y: number) => new Uint8Array(gunzipSync(readFileSync(new URL(`./fixtures/${x}-${y}.pbf.gz`, import.meta.url))));
const VIEW: [number, number, number, number] = [LIEBKNECHT[0] - 0.008, LIEBKNECHT[1] - 0.005, LIEBKNECHT[0] + 0.008, LIEBKNECHT[1] + 0.005];
const filled = () => { const i = new BridgeIndex(); for (const [x, y] of FIXTURE_TILES) i.add(x, y, bytes(x, y)); return i; };

describe('BridgeIndex', () => {
  it('gives what bridgesOfTiles gives for the same tiles (the worker runs this very class)', () => {
    expect(filled().scan(VIEW)).toEqual(bridgesOfTiles(fixtureTiles(), VIEW));
  });
  it('groups the bridges once while the tiles stay the same: a scan for another view only selects', () => {
    const i = filled();
    const a = i.scan(VIEW);
    const b = i.scan([VIEW[0] + 0.001, VIEW[1], VIEW[2] + 0.001, VIEW[3]]);
    // the same samples (not made again) for the bridges both views have
    expect(b.shown.filter((s) => a.shown.includes(s)).length).toBeGreaterThan(0);
    const all = i.scan(FIXTURE_BOX);
    expect(all.shown.filter((s) => a.shown.includes(s)).length).toBe(a.shown.length);
  });
  it('groups again when a tile comes or goes', () => {
    const i = filled();
    const a = i.scan(VIEW);
    i.drop(['14/8802/5373']);
    const b = i.scan(VIEW);
    expect(b.shown.some((s) => a.shown.includes(s))).toBe(false);
    // the bridge that needs the dropped tile is not there any more, and its tile is asked for
    expect(b.more).toContainEqual([8802, 5373]);
    i.add(8802, 5373, bytes(8802, 5373));
    expect(i.scan(VIEW).shown).toHaveLength(a.shown.length);
  });
  it('takes a tile that is none (null) as an empty one', () => {
    const i = new BridgeIndex();
    i.add(8801, 5373, null);
    expect(i.scan(VIEW)).toEqual({ shown: [], more: [], footprint: null, byGroup: {}, tunnels: {}, tunnelsWhole: true });
  });
});
