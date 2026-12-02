import { describe, expect, it } from 'vitest';
import { DEFAULT_PALETTE as C, Soup, type XY } from './deck';
import { buildDashes, buildSteps, buildStreet, KERB_W, kerbNear, LiftIndex, ROAD_TOP } from './roads';

const zs = (s: Soup) => { const out: number[] = []; for (let i = 2; i < s.pos.length; i += 3) out.push(s.pos[i]!); return out; };
const xs = (s: Soup) => { const out: number[] = []; for (let i = 0; i < s.pos.length; i += 3) out.push(s.pos[i]!); return out; };
const ys = (s: Soup) => { const out: number[] = []; for (let i = 1; i < s.pos.length; i += 3) out.push(s.pos[i]!); return out; };

describe('streets', () => {
  it('a slab: asphalt on top, the kerb beside it a step lower, the edge into the ground, as wide as a deck', () => {
    const out = new Soup();
    const p: XY[] = [[0, 0], [10, 0], [20, 0]];
    buildStreet(out, { p, top: [100.12, 100.12, 100.12], ground: [100, 100, 100], half: 3, kerb: true, surface: C.road }, C);
    const z = zs(out);
    expect(Math.max(...z)).toBeCloseTo(100.12);
    expect(Math.min(...z)).toBeLessThan(100);
    // the kerb reaches as far as a deck's (road + 0.7 m on each side)
    expect(Math.max(...ys(out))).toBeCloseTo(3 + KERB_W);
    // round ends beyond the line's ends
    expect(Math.max(...xs(out))).toBeGreaterThan(20 + 2.9);
  });

  it('parapets only where it is raised high over the ground (a ramp)', () => {
    const p: XY[] = [[0, 0], [10, 0]];
    const low = new Soup(), high = new Soup();
    buildStreet(low, { p, top: [100.12, 100.12], ground: [100, 100], half: 3, kerb: true, surface: C.road }, C);
    buildStreet(high, { p, top: [103, 103], ground: [100, 100], half: 3, kerb: true, surface: C.road }, C);
    expect(Math.max(...zs(high))).toBeCloseTo(103.95);
    expect(Math.max(...zs(low))).toBeCloseTo(100.12);
  });

  it('the kerb turns from the bridge colour to the street colour away from a deck end', () => {
    kerbNear(C, 0).forEach((v, i) => expect(v).toBeCloseTo(C.kerb[i]!));
    kerbNear(C, 100).forEach((v, i) => expect(v).toBeCloseTo(C.groundKerb[i]!));
  });
});

describe('lifts (the road under a ramp is the ramp)', () => {
  const lifts = new LiftIndex([{ p: [[0, 0], [10, 0], [20, 0], [30, 0]], z: [106, 105.4, 104.8, 104.2], half: 4 }]);
  it('raises a road that runs along the ramp, at the ramp height between its points', () => {
    expect(lifts.at(15, 1, 1, 0, true)).toBeCloseTo(105.1);
    expect(lifts.at(15, 1, -1, 0)).toBeCloseTo(105.1);
    expect(lifts.used.has(0)).toBe(true);
  });
  it('leaves a road that crosses it or runs beside it', () => {
    expect(lifts.at(15, 0, 0, 1)).toBeUndefined();
    expect(lifts.at(15, 6, 1, 0)).toBeUndefined();
    expect(lifts.at(60, 0, 1, 0)).toBeUndefined();
  });
});

describe('markings', () => {
  it('dashes as the flat markings lay them, on the surface', () => {
    const out = new Soup();
    buildDashes(out, [[0, 0], [30, 0]], 'a', () => 100.12, C);
    // 3 m dash, 6 m gap over 30 m: four dashes starting at 0, 9, 18, 27
    const x = xs(out);
    expect(Math.min(...x)).toBeCloseTo(0);
    expect(Math.max(...x)).toBeCloseTo(30);
    expect(x.some((v) => v > 3.01 && v < 8.99)).toBe(false);
    expect(zs(out).every((z) => z > 100.12)).toBe(true);
  });
});

describe('steps', () => {
  const flat = () => 100;
  it('a flight from the ground up to a deck end, one riser per 16 cm', () => {
    const out = new Soup();
    const count = buildSteps(out, [[0, 0], [8, 0]], 100.07, 104.07, flat, 1.8, C);
    expect(count).toBe(25);
    const z = zs(out);
    expect(Math.max(...z)).toBeCloseTo(104.07);
    // every step is a block down into the ground
    expect(Math.min(...z)).toBeLessThan(100);
  });
  it('the steps climb from the low end, whichever way the line runs', () => {
    const up = new Soup(), down = new Soup();
    buildSteps(up, [[0, 0], [8, 0]], 100, 102, flat, 1.8, C);
    buildSteps(down, [[0, 0], [8, 0]], 102, 100, flat, 1.8, C);
    const topNear = (s: Soup, x0: number) => { let m = -Infinity; const x = xs(s), z = zs(s); x.forEach((v, i) => { if (Math.abs(v - x0) < 0.2) m = Math.max(m, z[i]!); }); return m; };
    expect(topNear(up, 7.9)).toBeGreaterThan(topNear(up, 0.1));
    expect(topNear(down, 0.1)).toBeGreaterThan(topNear(down, 7.9));
  });
  it('nearly level: a footway, no steps', () => {
    const out = new Soup();
    expect(buildSteps(out, [[0, 0], [8, 0]], 100, 100.1, flat, 1.8, C)).toBe(0);
    expect(out.pos.length).toBeGreaterThan(0);
  });
  it('a road top lies where a deck end rests on the ground', () => {
    expect(ROAD_TOP).toBe(0.12);
  });
});
