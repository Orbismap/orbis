import { describe, expect, it } from 'vitest';
import { DEFAULT_PALETTE as C, Soup } from './deck';
import { buildSteps, inclined, LiftIndex, railSides } from './roads';

const zs = (s: Soup) => { const out: number[] = []; for (let i = 2; i < s.pos.length; i += 3) out.push(s.pos[i]!); return out; };
const xs = (s: Soup) => { const out: number[] = []; for (let i = 0; i < s.pos.length; i += 3) out.push(s.pos[i]!); return out; };
const ys = (s: Soup) => { const out: number[] = []; for (let i = 1; i < s.pos.length; i += 3) out.push(s.pos[i]!); return out; };

describe('lifts (what stands on a ramp)', () => {
  const lifts = new LiftIndex([{ p: [[0, 0], [10, 0], [20, 0], [30, 0]], z: [106, 105.4, 104.8, 104.2], half: 4 }]);
  it('raises a road that runs along the ramp, at the ramp height between its points', () => {
    expect(lifts.at(15, 1, 1, 0)).toBeCloseTo(105.1);
    expect(lifts.at(15, 1, -1, 0)).toBeCloseTo(105.1);
  });
  it('leaves a road that crosses it or runs beside it', () => {
    expect(lifts.at(15, 0, 0, 1)).toBeUndefined();
    expect(lifts.at(15, 6, 1, 0)).toBeUndefined();
    expect(lifts.at(60, 0, 1, 0)).toBeUndefined();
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
  it('nearly level: no steps, and nothing built (the flat footway of the map is the way)', () => {
    const out = new Soup();
    expect(buildSteps(out, [[0, 0], [8, 0]], 100, 100.1, flat, 1.8, C)).toBe(0);
    expect(out.pos.length).toBe(0);
  });
});

describe('steps with hints (the hint tiles)', () => {
  const flat = () => 100;
  const up = (hint?: Parameters<typeof buildSteps>[7], from = 100, to = 102.4) => { const out = new Soup(); const n = buildSteps(out, [[0, 0], [8, 0]], from, to, flat, 1.8, C, hint); return { out, n }; };
  const triangles = (s: Soup) => s.pos.length / 9;

  it('inclined: the hint says which end is the top, unless the terrain says the other by more than 2 m', () => {
    // the terrain agrees
    expect(inclined(100, 103, 'up')).toEqual([100, 103]);
    expect(inclined(103, 100, 'down')).toEqual([103, 100]);
    // the terrain says the other within 2 m (a flat spot, a quay wall it does not see): the hint decides
    expect(inclined(101, 100, 'up')).toEqual([100, 101]);
    expect(inclined(100, 101.5, 'down')).toEqual([101.5, 100]);
    // the terrain says it by more than 2 m: it wins
    expect(inclined(104, 100, 'up')).toEqual([104, 100]);
    expect(inclined(100, 103, 'down')).toEqual([100, 103]);
    // no hint: as it is
    expect(inclined(104, 100)).toEqual([104, 100]);
  });
  it('the top of the flight is where the incline says: the treads climb toward the end of the line for "up"', () => {
    const topNear = (s: Soup, x0: number) => { let m = -Infinity; const x = xs(s), z = zs(s); x.forEach((v, i) => { if (Math.abs(v - x0) < 0.2) m = Math.max(m, z[i]!); }); return m; };
    // the terrain has the start higher by 0.8 m; the hint says "up" (the end is the top)
    const { out } = up({ incline: 'up' }, 100.8, 100);
    expect(topNear(out, 7.9)).toBeGreaterThan(topNear(out, 0.1));
    // the terrain is sure (4 m): it wins over the hint
    const sure = up({ incline: 'up' }, 104, 100);
    expect(topNear(sure.out, 0.1)).toBeGreaterThan(topNear(sure.out, 7.9));
  });
  it('step_count sets the number of treads', () => {
    expect(up().n).toBe(15);
    expect(up({ stepCount: 9 }).n).toBe(9);
    expect(up({ stepCount: 31 }).n).toBe(31);
    expect(up({ stepCount: 1 }).n).toBe(15);
  });
  it('a handrail adds rails on the sides it names, left and right as seen going up', () => {
    const plain = triangles(up().out);
    const none = triangles(up({ handrail: 'no' }).out), both = triangles(up({ handrail: 'both' }).out), one = triangles(up({ handrail: 'left' }).out), mid = triangles(up({ handrail: 'center' }).out);
    expect(none).toBe(plain);
    expect(one).toBeGreaterThan(plain);
    expect(both).toBeGreaterThan(one);
    expect(mid).toBeGreaterThan(plain);
    // going up along +x: left is +y
    const rail = (side: 'left' | 'right') => { const a = up(), b = up({ handrail: side }); return ys(b.out).slice(ys(a.out).length); };
    expect(Math.min(...rail('left'))).toBeGreaterThan(0.5);
    expect(Math.max(...rail('right'))).toBeLessThan(-0.5);
    // the same side seen going up when the line runs down the stairs: the rail is on the other side of the line
    const down = new Soup(), downPlain = new Soup();
    buildSteps(down, [[0, 0], [8, 0]], 102.4, 100, flat, 1.8, C, { handrail: 'left' });
    buildSteps(downPlain, [[0, 0], [8, 0]], 102.4, 100, flat, 1.8, C);
    expect(Math.max(...ys(down).slice(ys(downPlain).length))).toBeLessThan(-0.5);
    // the posts and the rail stand over the treads
    expect(Math.max(...zs(up({ handrail: 'left' }).out))).toBeGreaterThan(102.4 + 0.8);
  });
  it('a ramp adds a narrow strip along the right side', () => {
    const plain = up(), ramp = up({ ramp: true });
    expect(triangles(ramp.out)).toBeGreaterThan(triangles(plain.out));
    const added = ys(ramp.out).slice(ys(plain.out).length);
    expect(Math.max(...added)).toBeLessThanOrEqual(-0.9 + 1e-9);
    expect(Math.min(...added)).toBeLessThan(-1.2);
    // it rises with the flight
    const z = zs(ramp.out).slice(zs(plain.out).length);
    expect(Math.max(...z) - Math.min(...z)).toBeGreaterThan(2);
  });
  it('is what it was without a hint, or with one that says nothing', () => {
    expect(up({}).out.pos).toEqual(up().out.pos);
    expect(up({ handrail: 'no' }).out.pos).toEqual(up().out.pos);
  });
  it('railSides: left and right as seen going up', () => {
    expect(railSides('both', true)).toEqual([1, -1]);
    expect(railSides('left', true)).toEqual([1]);
    expect(railSides('left', false)).toEqual([-1]);
    expect(railSides('right', true)).toEqual([-1]);
    expect(railSides('right', false)).toEqual([1]);
    expect(railSides('center', false)).toEqual([0]);
    expect(railSides('no', true)).toEqual([]);
    expect(railSides(undefined, true)).toEqual([]);
  });
});
