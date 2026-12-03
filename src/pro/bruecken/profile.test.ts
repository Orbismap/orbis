import { describe, expect, it } from 'vitest';
import { densify, type XY } from './deck';
import { easeCurves, END_RISE, GRADE, LIFT_M, middleOf, roundLine, solveProfiles, steadyGround, type ProfilePiece } from './profile';

/** a straight piece from x0 to x1 over the ground `g(x)` */
const piece = (id: string, x0: number, x1: number, o: Partial<ProfilePiece> & { g?: (x: number) => number } = {}): ProfilePiece => {
  const { p, s } = densify([[x0, 0], [x1, 0]] as XY[]);
  const g = o.g ?? (() => 0);
  return { id, kind: 'road', thick: 1.4, p, s, ground: p.map(([x]) => g(x)), needs: [], grounded: [true, true], joins: [[], []], ...o };
};
const steepest = (z: number[], s: readonly number[]) => Math.max(...z.slice(1).map((v, i) => Math.abs(v - z[i]!) / (s[i + 1]! - s[i]!)));

describe('solveProfiles', () => {
  it('leaves a bridge over nothing low: it rests on the ground at both ends', () => {
    const pc = piece('a', 0, 30);
    const z = solveProfiles([pc]).get('a')!;
    expect(z[0]).toBeCloseTo(LIFT_M);
    expect(Math.max(...z)).toBeLessThan(1.5);
  });
  it('clears a road under it, standing its ends no higher than an abutment may', () => {
    const pc = piece('a', 0, 60, { needs: [{ from: 24, to: 36, clr: 4.7 }] });
    const z = solveProfiles([pc]).get('a')!;
    const mid = z[pc.s.findIndex((d) => d >= 30)]!;
    expect(mid).toBeGreaterThanOrEqual(4.7 + 1.4 - 1e-6);
    expect(z[0]!).toBeLessThanOrEqual(END_RISE.road + 1e-6);
    expect(z[0]!).toBeGreaterThan(3);
  });
  it('rises from the shore over wide water no steeper than a road may climb', () => {
    const pc = piece('a', 0, 2000, { needs: [{ from: 400, to: 1600, clr: 50 }] });
    const z = solveProfiles([pc]).get('a')!;
    expect(z[pc.s.findIndex((d) => d >= 1000)]!).toBeGreaterThan(51);
    expect(steepest(z, pc.s)).toBeLessThan(GRADE.road * 1.15);
  });
  it('spans a valley straight from rim to rim instead of dipping into it', () => {
    const pc = piece('a', 0, 120, { g: (x) => (x > 20 && x < 100 ? 5 : 50) });
    const z = solveProfiles([pc]).get('a')!;
    expect(Math.min(...z)).toBeGreaterThan(45);
  });
  it('solves a bridge mapped in two pieces as one: high over the water at the joint, no step there', () => {
    const a = piece('a', 0, 800, { grounded: [true, false], joins: [[], [{ id: 'b', end: 0 }]], needs: [{ from: 500, to: 800, clr: 40 }] });
    const b = piece('b', 800, 1600, { grounded: [false, true], joins: [[{ id: 'a', end: 1 }], []], needs: [{ from: 0, to: 300, clr: 40 }] });
    const out = solveProfiles([a, b]);
    const za = out.get('a')!, zb = out.get('b')!;
    expect(za[za.length - 1]!).toBeCloseTo(zb[0]!, 6);
    expect(zb[0]!).toBeGreaterThan(41);
  });
  it('stands a deck over a lower one that it crosses', () => {
    const pc = piece('a', 0, 600, { below: (i) => (i > 48 && i < 54 ? 8 : undefined) });
    const z = solveProfiles([pc]).get('a')!;
    expect(Math.max(...z)).toBeGreaterThanOrEqual(8 + 5.2 + 1.4 - 1e-6);
  });
  it('comes down at a ground end that two pieces fork from (a slip road), like at any other end', () => {
    // the main road and its slip road start at one node at ground level and climb over a road 50 m on
    const needs = [{ from: 44, to: 56, clr: 4.7, on: 'line' as const }];
    const main = piece('main', 0, 120, { needs, joins: [[{ id: 'slip', end: 0 }], []] });
    const slip = piece('slip', 0, 120, { needs, joins: [[{ id: 'main', end: 0 }], []] });
    const alone = piece('alone', 0, 120, { needs });
    const forked = solveProfiles([main, slip]).get('main')!;
    const single = solveProfiles([alone]).get('alone')!;
    expect(forked[0]).toBeCloseTo(single[0]!, 1);
    expect(forked[0]!).toBeLessThan(forked[main.s.findIndex((d) => d >= 50)]! - 1);
  });
  it('lets an open end (the edge of the loaded tiles) hold the height the bridge has there', () => {
    const pc = piece('a', 0, 600, { grounded: [true, false], needs: [{ from: 300, to: 600, clr: 30 }] });
    const z = solveProfiles([pc]).get('a')!;
    expect(z[z.length - 1]!).toBeGreaterThan(30);
  });
});

describe('steadyGround', () => {
  it('drops a lone spike (a tree, a stray pixel) but keeps a slope', () => {
    const { s } = densify([[0, 0], [60, 0]] as XY[], 3);
    const g = s.map((d) => (Math.abs(d - 30) < 2 ? 25 : d * 0.1));
    const out = steadyGround(g, s);
    expect(out[s.findIndex((d) => d >= 30)]!).toBeLessThan(4);
    expect(out[s.length - 1]).toBeCloseTo(6);
  });
});

describe('easeCurves', () => {
  it('keeps the ends and a straight grade where they are, and rounds a crest', () => {
    const { s } = densify([[0, 0], [300, 0]] as XY[]);
    const straight = s.map((d) => d * 0.05);
    easeCurves(straight, s).forEach((v, i) => expect(v).toBeCloseTo(straight[i]!, 6));
    const crest = s.map((d) => 15 - Math.abs(d - 150) * 0.05);
    const eased = easeCurves(crest, s);
    expect(eased[0]).toBeCloseTo(crest[0]!);
    expect(eased[s.findIndex((d) => d >= 150)]!).toBeLessThan(15);
  });
});

describe('roundLine', () => {
  it('does not swing a long stretch out to the side because a short one beside it turns', () => {
    // a point every 15 m, then 940 m on without one: the stretch has to stay on its straight line
    const a: XY = [0, 0], b: XY = [15, 0], c: XY = [15 + 940 * Math.cos(0.35), 940 * Math.sin(0.35)];
    const out = roundLine([a, b, c]);
    const dx = c[0] - b[0], dy = c[1] - b[1], l = Math.hypot(dx, dy);
    // distance of every point to the straight stretch b-c, and to the line a-b extended
    for (const q of out) {
      const t = Math.max(0, Math.min(1, ((q[0] - b[0]) * dx + (q[1] - b[1]) * dy) / (l * l)));
      const toBC = Math.hypot(q[0] - (b[0] + dx * t), q[1] - (b[1] + dy * t));
      expect(Math.min(toBC, Math.abs(q[1]))).toBeLessThan(2);
    }
  });
  it('rounds a bend into short turns and leaves a straight line alone', () => {
    expect(roundLine([[0, 0], [50, 0], [100, 0]])).toHaveLength(3);
    const bent = roundLine([[0, 0], [50, 0], [80, 30]]);
    expect(bent.length).toBeGreaterThan(3);
    expect(bent[0]).toEqual([0, 0]);
    expect(bent[bent.length - 1]).toEqual([80, 30]);
  });
});

describe('short and flat bridges', () => {
  it('a city bridge over a river between quay walls stays a flat arch at street level', () => {
    // street 4 m over the water, a 60 m bridge: the water would ask for 4 m headroom and a 1.4 m deck
    const g = (x: number) => (x < 8 || x > 52 ? 4 : 0);
    const pc = piece('a', 0, 60, { g, needs: [{ from: 8, to: 52, clr: 4, on: 'water' }] });
    const z = solveProfiles([pc]).get('a')!;
    expect(Math.max(...z)).toBeLessThan(4 + LIFT_M + 0.02 * 30 + 0.05);
    expect(Math.max(...z)).toBeGreaterThan(4);
  });
  it('a long one still clears the water', () => {
    const pc = piece('a', 0, 400, { needs: [{ from: 50, to: 350, clr: 12, on: 'water' }] });
    expect(Math.max(...solveProfiles([pc]).get('a')!)).toBeGreaterThan(13.4 - 1e-6);
  });
  it('an overpass mapped in three pieces is one curve: no kink at the joints', () => {
    const a = piece('a', 0, 60, { grounded: [true, false], joins: [[], [{ id: 'b', end: 0 }]] });
    const b = piece('b', 60, 100, { grounded: [false, false], joins: [[{ id: 'a', end: 1 }], [{ id: 'c', end: 0 }]], needs: [{ from: 10, to: 30, clr: 4.7 }] });
    const c = piece('c', 100, 160, { grounded: [false, true], joins: [[{ id: 'b', end: 1 }], []] });
    const r = solveProfiles([a, b, c]);
    const z = [...r.get('a')!, ...r.get('b')!.slice(1), ...r.get('c')!.slice(1)];
    const s = [...a.s, ...b.s.slice(1).map((v) => v + 60), ...c.s.slice(1).map((v) => v + 100)];
    // between the abutments the grade changes little from one segment to the next (the old kinks at the joints and at the edge of the
    // headroom were jumps of 7 to 12 per cent)
    const grades = z.slice(1).map((v, i) => (v - z[i]!) / (s[i + 1]! - s[i]!));
    const jumps = grades.slice(1).map((v, i) => Math.abs(v - grades[i]!)).slice(2, -2);
    expect(Math.max(...jumps)).toBeLessThan(0.02);
    expect(Math.max(...z)).toBeGreaterThan(6.1 - 1e-6);
  });
});

describe('the hints of OpenStreetMap (the first rule)', () => {
  /** the lowest of the points at the middle */
  const midOf = (pc: ProfilePiece, z: number[]) => Math.min(...middleOf(pc.s).map((i) => z[i]!));
  it('holds the headroom for ships under the middle where an abutment would not stand that high', () => {
    const plain = piece('a', 0, 100);
    const hinted = piece('a', 0, 100, { hint: { clearance: 30 } });
    expect(midOf(plain, solveProfiles([plain]).get('a')!)).toBeLessThan(12);
    const z = solveProfiles([hinted]).get('a')!;
    expect(midOf(hinted, z)).toBeGreaterThanOrEqual(30 + 1.4 - 1e-6);
    // from there it comes down no steeper than the deck may: the ramps are what is long
    expect(steepest(z, hinted.s)).toBeLessThan(GRADE.road * 1.2);
  });
  it('measures the headroom from the ground (or the water) under the middle', () => {
    const pc = piece('a', 0, 100, { g: (x) => (x > 30 && x < 70 ? -4 : 0), hint: { clearance: 12 } });
    expect(midOf(pc, solveProfiles([pc]).get('a')!)).toBeGreaterThanOrEqual(-4 + 12 + 1.4 - 1e-6);
  });
  it('takes the larger need: a hint below what the road under it asks for changes nothing', () => {
    const needs = [{ from: 40, to: 60, clr: 20 }];
    const a = piece('a', 0, 100, { needs }), b = piece('a', 0, 100, { needs, hint: { clearance: 3 } });
    expect(solveProfiles([b]).get('a')).toEqual(solveProfiles([a]).get('a'));
  });
  it('stands the deck at the mapped height over the ground under the middle, as a target', () => {
    const plain = piece('a', 0, 100);
    const pc = piece('a', 0, 100, { hint: { height: 6 } });
    const z = solveProfiles([pc]).get('a')!;
    expect(midOf(pc, z)).toBeGreaterThanOrEqual(6 - 1e-6);
    expect(midOf(pc, z)).toBeGreaterThan(midOf(plain, solveProfiles([plain]).get('a')!) + 3);
    // the ends rest on the ground as before
    expect(z[0]!).toBeLessThanOrEqual(END_RISE.road + 1e-6);
  });
  it('does not stand higher than the abutments and the grade allow, however high the hint says', () => {
    const pc = piece('a', 0, 100, { hint: { height: 80 } });
    const z = solveProfiles([pc]).get('a')!;
    expect(Math.max(...z)).toBeLessThanOrEqual(END_RISE.road + GRADE.road * 50 + 1e-6);
    expect(steepest(z, pc.s)).toBeLessThan(GRADE.road * 1.15);
  });
  it('does not go below what the road under it asks for', () => {
    const pc = piece('a', 0, 100, { needs: [{ from: 40, to: 60, clr: 4.7 }], hint: { height: 2 } });
    expect(midOf(pc, solveProfiles([pc]).get('a')!)).toBeGreaterThanOrEqual(4.7 + 1.4 - 1e-6);
  });
  it('holds a piece that no abutment reaches to what an abutment at its ends could give it', () => {
    const pc = piece('a', 0, 20, { grounded: [false, false], hint: { height: 20 } });
    expect(Math.max(...solveProfiles([pc]).get('a')!)).toBeLessThanOrEqual(END_RISE.road + GRADE.road * 10 + 1e-6);
  });
  it('the middle is the point nearest to it, or the two it lies between', () => {
    expect(middleOf([0, 10, 20, 30, 40])).toEqual([2]);
    expect(middleOf([0, 10, 20, 30])).toEqual([1, 2]);
    expect(middleOf([0, 100])).toEqual([0, 1]);
  });
  it('is what it was without a hint', () => {
    const needs = [{ from: 24, to: 36, clr: 4.7 }];
    expect(solveProfiles([piece('a', 0, 60, { needs, hint: {} })])).toEqual(solveProfiles([piece('a', 0, 60, { needs })]));
  });
});
