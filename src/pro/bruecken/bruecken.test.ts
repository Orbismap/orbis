import { describe, expect, it } from 'vitest';
import type { BridgeSample } from '../../ext/types';
import { joinSideBySide, pierSpacing, placePiers, type Piece } from './bruecken';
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
