import { describe, expect, it } from 'vitest';
import { buildDeck, buildPortal, deckLevels, densify, seaRuns, sideNormals, LIFT_M, MIN_CLEAR_M, type XY } from './deck';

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

describe('deckLevels', () => {
  it('is a ramp between the ends over flat ground, resting on the ground at both ends', () => {
    const s = [0, 10, 20, 30];
    const z = deckLevels([0, 0, 0, 0], s);
    expect(z[0]).toBeCloseTo(LIFT_M);
    expect(z[3]).toBeCloseTo(LIFT_M);
    expect(z[1]!).toBeGreaterThanOrEqual(MIN_CLEAR_M * 0.6);
  });
  it('spans a valley: the deck stays at the height of the rims, not down in the valley', () => {
    const s = [0, 10, 20, 30, 40];
    const z = deckLevels([50, 30, 5, 30, 50], s);
    expect(z[2]!).toBeGreaterThan(45);
  });
  it('does not sink into a hill between its ends', () => {
    const s = [0, 10, 20, 30, 40];
    const g = [0, 5, 20, 5, 0];
    const z = deckLevels(g, s);
    z.forEach((v, i) => { if (i > 0 && i < 4) expect(v).toBeGreaterThan(g[i]!); });
  });
});

describe('sideNormals', () => {
  it('is the left normal on a straight line', () => {
    const n = sideNormals([[0, 0], [10, 0], [20, 0]]);
    for (const v of n) { expect(v[0]).toBeCloseTo(0); expect(v[1]).toBeCloseTo(1); }
  });
  it('caps the miter at a sharp bend', () => {
    const n = sideNormals([[0, 0], [10, 0], [0.1, 1]]);
    expect(Math.hypot(...n[1]!)).toBeLessThanOrEqual(1.6001);
  });
});

describe('buildDeck', () => {
  const line: XY[] = [[0, 0], [90, 0]];
  const flat = () => 0;
  it('builds a closed-looking deck: normals unit length, colours present', () => {
    const m = buildDeck({ pts: line, width: 9, kind: 'road', ground: flat })!;
    expect(m.pos.length).toBe(m.col.length);
    expect(m.pos.length).toBe(m.nor.length);
    expect(m.pos.length % 9).toBe(0);
    for (let i = 0; i < m.nor.length; i += 3) expect(Math.hypot(m.nor[i]!, m.nor[i + 1]!, m.nor[i + 2]!)).toBeCloseTo(1, 4);
    expect(m.length).toBeCloseTo(90);
  });
  it('has no piers over flat ground, but piers over a deep valley', () => {
    expect(buildDeck({ pts: line, width: 9, kind: 'road', ground: flat })!.piers).toBe(0);
    const valley = (x: number) => 40 * (1 - Math.sin((Math.PI * x) / 90) ** 2) * 0 + (x > 20 && x < 70 ? -25 : 0);
    const m = buildDeck({ pts: line, width: 9, kind: 'road', ground: valley })!;
    expect(m.piers).toBeGreaterThan(0);
  });
  it('a railway has no parapets: fewer triangles than a road of the same line', () => {
    const road = buildDeck({ pts: line, width: 6, kind: 'road', ground: flat })!;
    const rail = buildDeck({ pts: line, width: 6, kind: 'rail', ground: flat })!;
    expect(rail.pos.length).toBeLessThan(road.pos.length);
  });
  it('returns null for a line shorter than a metre', () => {
    expect(buildDeck({ pts: [[0, 0], [0.2, 0]], width: 6, kind: 'road', ground: flat })).toBeNull();
  });
  it('the top faces point up', () => {
    const m = buildDeck({ pts: line, width: 6, kind: 'rail', ground: flat })!;
    let up = 0;
    for (let i = 0; i < m.nor.length; i += 3) if (m.nor[i + 2]! > 0.99) up++;
    expect(up).toBeGreaterThan(0);
  });
  it('lays the centre line on a road: more triangles with a pattern than without, none on a path', () => {
    const plain = buildDeck({ pts: line, width: 9, kind: 'road', ground: flat })!;
    const marked = buildDeck({ pts: line, width: 9, kind: 'road', mid: 'a', ground: flat })!;
    const path = buildDeck({ pts: line, width: 3, kind: 'path', mid: 'a', ground: flat })!;
    const bare = buildDeck({ pts: line, width: 3, kind: 'path', ground: flat })!;
    expect(marked.pos.length).toBeGreaterThan(plain.pos.length);
    expect(path.pos.length).toBe(bare.pos.length);
  });
});

describe('buildPortal', () => {
  it('stands at the tunnel mouth: pillars, lintel and a dark bore, all above the ground it stands on', () => {
    const m = buildPortal({ at: [0, 0], into: [1, 0], width: 7, kind: 'road', ground: 120 });
    expect(m.pos.length).toBeGreaterThan(0);
    expect(m.pos.length % 9).toBe(0);
    let lowest = Infinity;
    for (let i = 2; i < m.pos.length; i += 3) lowest = Math.min(lowest, m.pos[i]!);
    expect(lowest).toBeGreaterThan(119);
    for (let i = 0; i < m.nor.length; i += 3) expect(Math.hypot(m.nor[i]!, m.nor[i + 1]!, m.nor[i + 2]!)).toBeCloseTo(1, 4);
  });
});

describe('long bridges over the sea', () => {
  const long: XY[] = [[0, 0], [1000, 0]];
  // land for the first and last 100 m, sea between (the terrain model is 0 on the sea)
  const coast = (x: number) => (x < 100 || x > 900 ? 20 : 0);

  it('seaRuns finds the stretches of open sea of a minimum length', () => {
    const s = [0, 100, 200, 300, 400];
    expect(seaRuns([20, 0, 0, 0, 20], s, 150)).toEqual([[1, 3]]);
    expect(seaRuns([20, 0, 0, 20, 20], s, 150)).toEqual([]);
  });
  it('the deck arches over a long stretch of sea and rests on the ground at the ends', () => {
    const { p, s } = densify(long);
    const g = p.map(([x]) => coast(x));
    const flat = deckLevels(p.map(() => 20), s, [20, 20]);
    const z = deckLevels(g, s, [20, 20]);
    const mid = Math.floor(p.length / 2);
    expect(z[mid]!).toBeGreaterThan(flat[mid]! + 20);
    expect(z[0]).toBeCloseTo(20);
    expect(z[z.length - 1]).toBeCloseTo(20);
  });
  it('a short stretch of water (a river) is not arched', () => {
    const { p, s } = densify([[0, 0], [100, 0]]);
    const g = p.map(([x]) => (x > 30 && x < 70 ? 0 : 10));
    const z = deckLevels(g, s, [10, 10]);
    expect(Math.max(...z)).toBeLessThan(11);
  });
  it('has no piers in the open sea, only near the coast', () => {
    const m = buildDeck({ pts: long, width: 9, kind: 'road', ground: coast })!;
    // 1000 m would carry 30 piers at 32 m: the 800 m of sea between the coasts carry none
    expect(m.piers).toBeLessThan(10);
  });
});
