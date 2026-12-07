import { describe, expect, it } from 'vitest';
import type { BridgeSample } from '../../ext/types';
import { endsFromRoad, groundWithoutBridge } from './freeground';
import { forgetSolved, localFrame, solveBridges, type GroundAt } from './scene';

// A deck 200 m long along x over a valley, as the elevation model holds it: plateaus at 10 m at both ends, a valley at 0 under the middle, and the deck's own
// ridge (10 m) along the line, 12 m wide (the bridge in the terrain model).
const ORIGIN: [number, number] = [13.4, 52.5];
const { kx } = localFrame(ORIGIN);
const model = (x: number, y: number) => (x < 30 || x > 170 ? 10 : Math.abs(y) <= 6 ? 10 : 0);
const groundAt: GroundAt = () => model;
const sample = (o: Partial<BridgeSample> = {}): BridgeSample => ({
  id: 'b1', group: 'g', line: [ORIGIN, [ORIGIN[0] + 200 / kx, ORIGIN[1]]], kind: 'road', widthM: 8, layer: 1, mid: '', tunnel: false, portals: [false, false], grounded: [true, true],
  joins: [[], []], needs: [], approach: [null, null], area: null, ...o,
});

describe('the ground without the bridge', () => {
  it('is the valley under the deck, and the real ground at grounded ends', () => {
    forgetSolved();
    const { pieces, stations } = solveBridges([sample()], ORIGIN, groundAt, false);
    const pc = pieces[0]!;
    pc.p.forEach(([x], i) => {
      const x0 = x - pc.p[0]![0];
      if (x0 > 60 && x0 < 140) expect(pc.ground[i]!, `at ${x0}`).toBeLessThan(0.3);
      if (x0 < 1 || x0 > 199) expect(pc.ground[i]!).toBeGreaterThan(9.5);
    });
    expect(pc.ridge).toBeGreaterThan(5);
    // the deck stands high over the valley now: it has piers where the ridge made it a dam
    expect(stations[0]!.length).toBeGreaterThan(0);
    pc.p.forEach((_, i) => { if (pc.s[i]! > 60 && pc.s[i]! < 140) expect(pc.z[i]! - pc.ground[i]!).toBeGreaterThan(5); });
  });
  it('takes nothing out where the ground beside the deck is no lower (a cutting, a flat bridge)', () => {
    const p: [number, number][] = [[0, 0], [10, 0], [20, 0]];
    const n: [number, number][] = p.map(() => [0, 1]);
    const centre = [5, 5, 5];
    expect(groundWithoutBridge(p, n, [0, 10, 20], centre, 4, () => 5, [false, false])).toEqual(centre);
    expect(groundWithoutBridge(p, n, [0, 10, 20], centre, 4, () => 9, [false, false])).toEqual(centre);
    expect(groundWithoutBridge(p, n, [0, 10, 20], centre, 4, () => NaN, [false, false])).toEqual(centre);
  });
  it('ignores a ramp that shows on one side at some of the margins (it only lifts the mean of those margins)', () => {
    const p: [number, number][] = [[0, 0], [10, 0]];
    const n: [number, number][] = [[0, 1], [0, 1]];
    // both banks 2 m, but the right side has a ramp (9 m) at the 6 m and 10 m margins (4 m half width: y = -10 and -14)
    const g = (_x: number, y: number) => (y < 0 && (Math.abs(y + 10) < 0.01 || Math.abs(y + 14) < 0.01) ? 9 : 2);
    expect(groundWithoutBridge(p, n, [0, 10], [9, 9], 4, g, [false, false])).toEqual([2, 2]);
  });
  it('follows a slope across the bridge: a ridge on the line of a cross-sloped plane comes out as the plane\'s height, whatever the slope', () => {
    const p: [number, number][] = [[0, 0], [10, 0], [20, 0]];
    const n: [number, number][] = p.map(() => [0, 1]);
    // the sides are averaged at the same distance, so the plane's height at the line comes out exactly (the minimum of both sides would be 2.4 m too low on 10 %)
    for (const slope of [0.02, 0.1, 0.3]) {
      const ridged = (_x: number, y: number) => (Math.abs(y) <= 4 ? 40 : 20 + slope * y);
      const out = groundWithoutBridge(p, n, [0, 10, 20], [40, 40, 40], 4, ridged, [false, false]);
      out.forEach((v) => expect(Math.abs(v - 20), `slope ${slope}`).toBeLessThan(0.1));
    }
  });
  it('still gives the low ground over a river with banks on both sides (a valley)', () => {
    const p: [number, number][] = [[0, 0], [10, 0]];
    const n: [number, number][] = [[0, 1], [0, 1]];
    // the banks are 2 m low on both sides, at the line the deck's ridge stands 10 m
    const valley = (_x: number, y: number) => (Math.abs(y) <= 4 ? 10 : 2 + 0.01 * Math.abs(y));
    const out = groundWithoutBridge(p, n, [0, 10], [10, 10], 4, valley, [false, false]);
    out.forEach((v) => expect(v).toBeLessThan(2.3));
  });
  it('uses the one bank that has ground, and the centre where there is none', () => {
    const p: [number, number][] = [[0, 0]];
    const n: [number, number][] = [[0, 1]];
    expect(groundWithoutBridge(p, n, [0], [9], 4, (_x, y) => (y > 0 ? 3 : NaN), [false, false])).toEqual([3]);
  });
  it('reads past the sidewalks of a wide bridge: a road with a footway 8 m off on each side still gets the valley', () => {
    // the ridge of the whole structure is 26 m wide (road and two footways); the road's own sides, 6 and 10 m beyond its edge, are still on it
    const wide = (x: number, y: number) => (x < 30 || x > 170 ? 10 : Math.abs(y) <= 13 ? 10 : 0);
    forgetSolved();
    const dy = 8.3 / 111_200;
    const foot = (sg: number): BridgeSample => sample({ id: `f${sg}`, kind: 'path', widthM: 2.8, line: [[ORIGIN[0], ORIGIN[1] + sg * dy], [ORIGIN[0] + 200 / kx, ORIGIN[1] + sg * dy]] });
    const { pieces } = solveBridges([sample(), foot(1), foot(-1)], ORIGIN, () => wide, false);
    for (const pc of pieces) pc.p.forEach((_, i) => { if (pc.s[i]! > 60 && pc.s[i]! < 140) expect(pc.ground[i]!, `${pc.b.id} at ${pc.s[i]}`).toBeLessThan(0.5); });
  });
  it('is the same wherever the build\'s origin is', () => {
    forgetSolved();
    const a = solveBridges([sample()], ORIGIN, groundAt, false).pieces[0]!;
    const shift = (x: number, y: number) => model(x, y);
    forgetSolved();
    const b = solveBridges([sample()], [ORIGIN[0] + 0.01, ORIGIN[1] + 0.005], () => shift, false).pieces[0]!;
    expect(b.ground).toEqual(a.ground);
  });
});

describe('the ends of a bridge take the height of the road beyond', () => {
  const p: [number, number][] = Array.from({ length: 11 }, (_, i) => [i * 4, 0]);
  const s = p.map(([x]) => x);
  const lift = (ground: (x: number) => number) => endsFromRoad(p, s, p.map(([x]) => ground(x)), (x) => ground(x), [true, true]);
  it('at a quay wall the model smears into the river: up to the street', () => {
    // water from x = 6 to 34, the banks at 35, the ends already half way down
    const bank = (x: number) => (x < -2 || x > 42 ? 35 : x < 6 || x > 34 ? 33 : 27);
    const z = lift(bank);
    expect(z[0]).toBe(35);
    expect(z[10]).toBe(35);
    expect(z[5]).toBe(27);
  });
  it('changes nothing where the street just climbs or falls toward the bridge', () => {
    for (const grade of [0.08, -0.08]) expect(lift((x) => 100 + grade * x)).toEqual(p.map(([x]) => 100 + grade * x));
  });
});
