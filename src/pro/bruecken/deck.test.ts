import { describe, expect, it } from 'vitest';
import { buildDeck, buildPortal, DEFAULT_PALETTE, densify, palette, sideNormals, TOP_GAIN, type DeckInput, type XY } from './deck';

describe('densify', () => {
  it('cuts a long segment into pieces no longer than the step and keeps the length', () => {
    const { p, s } = densify([[0, 0], [100, 0]], 6);
    expect(p.length).toBe(18);
    expect(s[s.length - 1]).toBeCloseTo(100);
    for (let i = 1; i < s.length; i++) expect(s[i]! - s[i - 1]!).toBeLessThanOrEqual(6.0001);
  });
  it('drops repeated points', () => {
    expect(densify([[0, 0], [0, 0], [10, 0]], 6).p.length).toBe(3);
  });
});

describe('sideNormals', () => {
  it('is the left normal on a straight line', () => {
    for (const v of sideNormals([[0, 0], [10, 0], [20, 0]])) { expect(v[0]).toBeCloseTo(0); expect(v[1]).toBeCloseTo(1); }
  });
  it('caps the miter at a sharp bend', () => {
    expect(Math.hypot(...sideNormals([[0, 0], [10, 0], [0.1, 1]])[1]!)).toBeLessThanOrEqual(1.6001);
  });
});

/** a straight deck 90 m long at `h` over flat ground at 0 */
const deck = (o: Partial<DeckInput> & { h?: number } = {}): DeckInput => {
  const { p, s } = densify([[0, 0], [90, 0]] as XY[]);
  return { p, s, top: p.map(() => o.h ?? 10), ground: p.map(() => 0), width: 9, kind: 'road', ...o };
};
const lowest = (pos: Float32Array) => { let m = Infinity; for (let i = 2; i < pos.length; i += 3) m = Math.min(m, pos[i]!); return m; };

describe('buildDeck', () => {
  it('is triangles with unit normals and a colour per vertex', () => {
    const m = buildDeck(deck())!;
    expect(m.pos.length).toBe(m.col.length);
    expect(m.pos.length % 9).toBe(0);
    for (let i = 0; i < m.nor.length; i += 3) expect(Math.hypot(m.nor[i]!, m.nor[i + 1]!, m.nor[i + 2]!)).toBeCloseTo(1, 4);
  });
  it('builds the piers it is given, where the deck is high enough over the ground', () => {
    expect(buildDeck(deck({ piers: [30, 60] }))!.piers).toBe(2);
    expect(buildDeck(deck({ h: 2, piers: [30, 60] }))!.piers).toBe(0);
  });
  it('stands piers down into the ground', () => {
    expect(lowest(buildDeck(deck({ h: 30, piers: [45] }))!.pos)).toBeLessThan(0);
    expect(lowest(buildDeck(deck({ h: 30 }))!.pos)).toBeGreaterThan(20);
  });
  it('a ramp has walls down to the ground and no piers', () => {
    const m = buildDeck(deck({ h: 4, solid: true, piers: [45] }))!;
    expect(m.piers).toBe(0);
    expect(lowest(m.pos)).toBeLessThan(0);
  });
  it('lays a centre line on a road that has one, none on a path', () => {
    const plain = buildDeck(deck())!, marked = buildDeck(deck({ mid: 'a' }))!;
    expect(marked.pos.length).toBeGreaterThan(plain.pos.length);
    const path = buildDeck(deck({ kind: 'path', width: 3, mid: 'a' }))!, bare = buildDeck(deck({ kind: 'path', width: 3 }))!;
    expect(path.pos.length).toBe(bare.pos.length);
  });
  it('leaves the parapet out on a side where the deck meets the one beside it', () => {
    const both = buildDeck(deck({ kind: 'path', width: 3 }))!;
    const open = buildDeck(deck({ kind: 'path', width: 3, wallL: densify([[0, 0], [90, 0]] as XY[]).p.map(() => false) }))!;
    expect(open.pos.length).toBeLessThan(both.pos.length);
  });
  it('returns null for a line shorter than a metre', () => {
    expect(buildDeck({ p: [[0, 0], [0.2, 0]], s: [0, 0.2], top: [1, 1], ground: [0, 0], width: 6, kind: 'road' })).toBeNull();
  });
});

describe('palette', () => {
  it('gives the deck the asphalt of the flat road, raised by what the light takes', () => {
    const pal = palette({ asphalt: '#808080', mark: '#ffffff', foot: '#000000', bridgeKerb: '#000000' }, true);
    // #80 is 0.2158 linear
    expect(pal.road[0]).toBeCloseTo(0.2158 * TOP_GAIN, 3);
  });
  it('has light concrete on a light map and dark concrete on a dark one', () => {
    const road = { asphalt: '#808080', mark: '#ffffff', foot: '#000000', bridgeKerb: '#000000' };
    expect(palette(road, false).fascia[0]).toBeGreaterThan(palette(road, true).fascia[0] * 3);
    expect(DEFAULT_PALETTE.fascia[0]).toBeGreaterThan(DEFAULT_PALETTE.road[0]);
  });
});

describe('buildPortal', () => {
  it('stands at the tunnel mouth, above the ground it stands on but for its footings', () => {
    const m = buildPortal({ at: [0, 0], into: [1, 0], width: 7, kind: 'road', ground: 120 });
    expect(m.pos.length % 9).toBe(0);
    expect(lowest(m.pos)).toBeGreaterThan(119);
  });
});
