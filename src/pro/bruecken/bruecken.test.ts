import { describe, expect, it } from 'vitest';
import type { BridgeSample } from '../../ext/types';
import { alignCompanions, clearOverlaps, joinSideBySide, linkProfile, pierSpacing, placePiers, type Piece } from './bruecken';
import { fitToAreas } from './scene';
import { densify, sideNormals, type XY } from './deck';

/** a straight deck along x at y, `h` over the ground */
const piece = (id: string, y: number, o: { h?: number; width?: number; len?: number; needs?: BridgeSample['needs']; kind?: BridgeSample['kind'] } = {}): Piece => {
  const { p, s } = densify([[0, y], [o.len ?? 300, y]] as XY[]);
  const half = (o.width ?? 9) / 2;
  const n = sideNormals(p);
  const b = { id, kind: o.kind ?? 'road', widthM: half * 2, layer: 1, needs: o.needs ?? [], line: [], mid: '', tunnel: false, portals: [false, false], grounded: [true, true], joins: [[], []], approach: [null, null] } as unknown as BridgeSample;
  return { b, p, s, ground: p.map(() => 0), n, t: n.map(([x, yy]) => [yy, -x] as XY), half, thick: 1.4, z: p.map(() => o.h ?? 20), left: p.map(() => half), right: p.map(() => half), wallL: p.map(() => true), wallR: p.map(() => true) };
};

describe('joinSideBySide', () => {
  it('joins the two decks of a road mapped one way per direction: they meet in the middle, no parapet between, the higher height', () => {
    const north = piece('n', 7, { h: 20.5 }), south = piece('s', -7, { h: 20 });
    joinSideBySide([north, south]);
    const i = 20;
    expect(north.wallR[i]).toBe(false);
    expect(south.wallL[i]).toBe(false);
    expect(north.wallL[i]).toBe(true);
    expect(north.right[i]).toBeCloseTo(7.05, 1);
    expect(south.z[i]).toBeCloseTo(20.5);
  });
  it('leaves decks apart that are far apart, or one over the other', () => {
    const a = piece('a', 0), far = piece('b', 30), over = piece('c', 8, { h: 30 });
    joinSideBySide([a, far, over]);
    expect(a.wallL.every(Boolean)).toBe(true);
  });
});

describe('placePiers', () => {
  it('spaces piers by the height of the deck', () => {
    const [low] = placePiers([piece('a', 0, { h: 6 })]);
    const [high] = placePiers([piece('b', 0, { h: 60 })]);
    expect(low!.length).toBeGreaterThan(high!.length);
    expect(high![1]! - high![0]!).toBeCloseTo(pierSpacing(60 - 1.4), -1);
  });
  it('keeps piers off a road under the deck', () => {
    const [mine] = placePiers([piece('a', 0, { h: 10, needs: [{ from: 0, to: 300, clr: 4.7, on: 'line' }].map((n) => ({ ...n, from: 40, to: 60 })) as BridgeSample['needs'] })]);
    expect(mine!.some((d) => d >= 38.5 && d <= 61.5)).toBe(false);
  });
  it('stands the piers of joined decks in line', () => {
    const [a, b] = placePiers([piece('a', 7, { len: 320 }), piece('b', -7)]);
    for (const d of b!) expect(a!.some((e) => Math.abs(e - d) < 1)).toBe(true);
  });
});

describe('alignCompanions', () => {
  it('puts a footway along a road at the height of the road, not on a profile of its own', () => {
    const road = piece('r', 0, { h: 62 }), walk = piece('w', 8, { h: 40, width: 2.8, kind: 'path' });
    alignCompanions([road, walk]);
    walk.z.forEach((z) => expect(z).toBeCloseTo(62));
  });
  it('lets a footway that leaves the road go back to its own height, over a stretch', () => {
    const road = piece('r', 0, { h: 62, len: 150 }), walk = piece('w', 8, { h: 40, width: 2.8, kind: 'path', len: 300 });
    alignCompanions([road, walk]);
    expect(walk.z[0]).toBeCloseTo(62);
    expect(walk.z[walk.z.length - 1]).toBeCloseTo(40);
    for (let i = 1; i < walk.z.length; i++) expect(Math.abs(walk.z[i]! - walk.z[i - 1]!)).toBeLessThan(7);
  });
  it('leaves a footway alone that is far from every road, or on another layer far above or below it', () => {
    const road = piece('r', 0, { h: 62 }), far = piece('f', 60, { h: 40, kind: 'path' }), other = piece('o', 8, { h: 40, kind: 'path' });
    other.b.layer = 2;
    alignCompanions([road, far, other]);
    expect(far.z[0]).toBeCloseTo(40);
    expect(other.z[0]).toBeCloseTo(40);
  });
  it('takes a sidewalk mapped a layer lower than its road, a few metres off its height, as the road\'s', () => {
    const road = piece('r', 0, { h: 37.3 }), walk = piece('w', 7, { h: 41, kind: 'path' });
    road.b.layer = 2;
    alignCompanions([road, walk]);
    expect(walk.z[20]).toBeCloseTo(37.3);
  });
});

describe('joinSideBySide, a footway beside a road', () => {
  it('joins it to the road over a gap of a dozen metres, the footway reaching to the road\'s edge, the road as it is', () => {
    const road = piece('r', 0, { h: 62 }), walk = piece('w', 16, { h: 62, width: 2.8, kind: 'path' });
    joinSideBySide([road, walk]);
    const i = 20;
    // 16 m between the middles, the road's half width 4.5: the footway reaches over 11.5 m to its edge
    expect(walk.right[i]).toBeCloseTo(16 - 4.5 + 0.05, 1);
    expect(walk.wallR[i]).toBe(false);
    expect(road.left[i]).toBeCloseTo(4.5, 1);
    expect(road.wallL[i]).toBe(false);
  });
  it('leaves a footway far from the road alone', () => {
    const road = piece('r', 0, { h: 62 }), walk = piece('w', 40, { h: 62, width: 2.8, kind: 'path' });
    joinSideBySide([road, walk]);
    expect(walk.wallR.every(Boolean)).toBe(true);
  });
});

/** a deck from (x0, y0) to (x1, y1) */
const deckAlong = (id: string, a: XY, b: XY, width: number, h = 6): Piece => {
  const { p, s } = densify([a, b]);
  const half = width / 2;
  const n = sideNormals(p);
  const bs = { id, kind: 'road', widthM: width, layer: 1, needs: [], line: [], mid: '', tunnel: false, portals: [false, false], grounded: [true, true], joins: [[], []], approach: [null, null] } as unknown as BridgeSample;
  return { b: bs, p, s, ground: p.map(() => 0), n, t: n.map(([x, y]) => [y, -x] as XY), half, thick: 1.4, z: p.map(() => h), left: p.map(() => half), right: p.map(() => half), wallL: p.map(() => true), wallR: p.map(() => true) };
};

describe('clearOverlaps', () => {
  it('leaves out the parapets of a slip road where they stand on the deck it forks off, and sinks it under that deck', () => {
    const main = deckAlong('main', [0, 0], [200, 0], 10);
    const slip = deckAlong('slip', [0, 0], [200, -16], 6);
    clearOverlaps([main, slip]);
    // at the fork the slip road lies all on the main deck: no parapet of its own, a few centimetres under it
    expect(slip.wallL[2]).toBe(false);
    expect(slip.wallR[2]).toBe(false);
    expect(slip.z[2]).toBeLessThan(main.z[2]!);
    // the main deck keeps its outer parapets
    expect(main.wallL[2]).toBe(true);
    expect(main.wallR[2]).toBe(true);
    // far out the two are apart: both parapets of the slip road stand, at its own height
    const last = slip.p.length - 1;
    expect(slip.wallL[last]).toBe(true);
    expect(slip.wallR[last]).toBe(true);
    expect(slip.z[last]).toBe(6);
  });
  it('leaves decks at different heights as they are', () => {
    const low = deckAlong('low', [0, 0], [200, 0], 10, 6), high = deckAlong('high', [0, 2], [200, 2], 10, 14);
    clearOverlaps([low, high]);
    expect([...low.wallL, ...low.wallR, ...high.wallL, ...high.wallR].every(Boolean)).toBe(true);
  });
});

describe('linkProfile', () => {
  const s = Array.from({ length: 51 }, (_, i) => i * 4);
  const flat = s.map(() => 0);
  it('comes down from both decks and rests on the ground between, where the stretch is long enough', () => {
    const z = linkProfile(s, flat, 5, 4);
    expect(z[0]).toBeCloseTo(5);
    expect(z[z.length - 1]).toBeCloseTo(4);
    expect(Math.min(...z)).toBeCloseTo(0.05);
  });
  it('runs straight from deck to deck where it is too short to come down', () => {
    const short = s.slice(0, 14);
    const z = linkProfile(short, short.map(() => 0), 4.6, 4);
    expect(z[0]).toBeCloseTo(4.6);
    expect(z[z.length - 1]).toBeCloseTo(4);
    z.forEach((v, i) => i && expect(v).toBeLessThanOrEqual(z[i - 1]! + 1e-9));
  });
});

describe('bridge areas', () => {
  it('a deck fills out to its mapped outline (sidewalks), and is narrowed where the outline is narrower', () => {
    const pc = piece('a', 0, { width: 9 });
    // 9 m to the north, 2.5 m (narrower than the deck's 4.5) to the south
    pc.area = [[-5, -2.5], [305, -2.5], [305, 9], [-5, 9]];
    fitToAreas([pc]);
    expect(pc.left[20]).toBeCloseTo(9);
    expect(pc.right[20]).toBeCloseTo(4.5 * 0.6);
  });
  it('reaches no further than a sidewalk is wide, and not over another deck of the bridge', () => {
    const road = piece('r', 0, { width: 9 }), walk = piece('w', 7, { width: 3 });
    for (const pc of [road, walk]) pc.area = [[-5, -30], [305, -30], [305, 9], [-5, 9]];
    fitToAreas([road, walk]);
    // to the south the outline is 30 m off: too far for a sidewalk; to the north the footway lies between
    expect(road.right[20]).toBeCloseTo(4.5);
    expect(road.left[20]).toBeCloseTo(4.5);
    expect(walk.left[20]).toBeCloseTo(2);
  });
});

describe('a short link over a dip', () => {
  it('runs straight from deck to deck where the ground is only a little lower (a cutting under it)', () => {
    const s = Array.from({ length: 13 }, (_, i) => i * 4);
    const g = s.map(() => 73.9);
    const z = linkProfile(s, g, 75.3, 75.8);
    z.forEach((v, i) => expect(v).toBeCloseTo(75.3 + (0.5 * s[i]!) / 48));
  });
});

describe('bridge outlines of the hint tiles', () => {
  it('reach further than the outline of the base map does', () => {
    // the outline lies 12 m to the north of the centre line: too far for the base map's outline (6 m beyond the deck's edge), not for the hint tiles'
    const a = piece('a', 0, { width: 9 }), b = piece('b', 0, { width: 9 });
    a.area = [[-5, -4.5], [305, -4.5], [305, 12], [-5, 12]];
    b.outline = [[[-5, -4.5], [305, -4.5], [305, 12], [-5, 12]]];
    fitToAreas([a]);
    fitToAreas([b]);
    expect(a.left[20]).toBeCloseTo(4.5);
    expect(b.left[20]).toBeCloseTo(12);
    expect(b.right[20]).toBeCloseTo(4.5);
  });
  it('do not run the deck to a point where they end with it: the ends are as wide as the deck just inside', () => {
    // the outline starts 2 m in and its end edge is slanted, as mapped bridges' are
    const pc = piece('a', 0, { width: 3 });
    pc.outline = [[[2, 14], [298, 14], [297, -12], [3, -10]]];
    fitToAreas([pc]);
    const last = pc.p.length - 1;
    for (const i of [0, 1, last - 1, last]) {
      expect(pc.left[i]).toBeCloseTo(14, 0);
      expect(pc.right[i]).toBeGreaterThan(9.5);
    }
  });
  it('come first: the hint outline decides where the base map has another', () => {
    const pc = piece('a', 0, { width: 9 });
    pc.area = [[-5, -4.5], [305, -4.5], [305, 5], [-5, 5]];
    pc.outline = [[[-5, -4.5], [305, -4.5], [305, 9], [-5, 9]]];
    fitToAreas([pc]);
    expect(pc.left[20]).toBeCloseTo(9);
  });
  it('are in several rings where a tile edge cut them: the crossing nearest wins', () => {
    const pc = piece('a', 0, { width: 9 });
    pc.outline = [[[-5, -4.5], [150, -4.5], [150, 8], [-5, 8]], [[145, -4.5], [305, -4.5], [305, 8], [145, 8]]];
    fitToAreas([pc]);
    expect(pc.left[20]).toBeCloseTo(8);
    expect(pc.left[40]).toBeCloseTo(8);
  });
  it('narrow a deck to the outline, never below a metre a side or above 30', () => {
    // a footway of 2 m on a hair of an outline; a deck of 40 m in an outline of 33 m a side
    const narrow = piece('n', 0, { width: 2 }), wide = piece('w', 0, { width: 40 });
    narrow.outline = [[[-5, -0.2], [305, -0.2], [305, 0.3], [-5, 0.3]]];
    wide.outline = [[[-5, -33], [305, -33], [305, 33], [-5, 33]]];
    fitToAreas([narrow, wide]);
    expect(narrow.left[20]).toBeCloseTo(1);
    // 20 m a side, the outline 13 m beyond that: reached, but no deck is more than 30 m a side
    expect(wide.left[20]).toBeCloseTo(30);
    // a way far off the middle of its structure still reaches both edges; beyond the widest a deck may be, the outline is not followed
    const off = piece('o', 0, { width: 3 });
    off.outline = [[[-5, -12], [305, -12], [305, 20], [-5, 20]]];
    fitToAreas([off]);
    expect(off.left[20]).toBeCloseTo(20);
    expect(off.right[20]).toBeCloseTo(12);
    const far = piece('f', 0, { width: 9 });
    far.outline = [[[-5, -12], [305, -12], [305, 35], [-5, 35]]];
    fitToAreas([far]);
    expect(far.left[20]).toBeCloseTo(4.5);
  });
});
