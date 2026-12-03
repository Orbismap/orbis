import { describe, expect, it } from 'vitest';
import { DEFAULT_PALETTE as C, Soup, type XY } from './deck';
import { blendTops, buildDashes, buildSteps, buildStreet, FOOT_BLEND_M, inclined, KERB_W, kerbNear, LiftIndex, offLifts, railSides, ROAD_TOP, streetLine } from './roads';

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

  it('no round end where the street gives none (it ends on another street, a deck, or where a ramp takes over)', () => {
    const out = new Soup();
    buildStreet(out, { p: [[0, 0], [10, 0]], top: [100.12, 100.12], ground: [100, 100], half: 3, kerb: true, surface: C.road, caps: [false, false] }, C);
    expect(Math.max(...xs(out))).toBeCloseTo(10);
    expect(Math.min(...xs(out))).toBeCloseTo(0);
  });

  it('the kerb turns from the bridge colour to the street colour away from a deck end', () => {
    kerbNear(C, 0).forEach((v, i) => expect(v).toBeCloseTo(C.kerb[i]!));
    kerbNear(C, 100).forEach((v, i) => expect(v).toBeCloseTo(C.groundKerb[i]!));
  });

  it('a street is densified at the street step, with its heading at every point', () => {
    const { p, t } = streetLine([[0, 0], [30, 0]]);
    expect(p).toHaveLength(6);
    t.forEach(([tx, ty]) => { expect(tx).toBeCloseTo(1); expect(ty).toBeCloseTo(0); });
  });
});

describe('the street where a ramp carries the road', () => {
  /** a ramp along the x axis from x = 0 (the deck's end, 6 m up) down to its foot at x = 100, points every 4 m as the build samples one, 4 m wide each side */
  const xsRamp = Array.from({ length: 26 }, (_, i) => i * 4);
  const ramp = { p: xsRamp.map((x): XY => [x, 0]), z: xsRamp.map((x) => 106 - (5.95 * x) / 100), half: 4 };
  const lifts = new LiftIndex([ramp]);
  const at = (x: number, y: number, tx: number, ty: number) => lifts.at(x, y, tx, ty);
  const street = (pts: XY[]) => { const { p, t } = streetLine(pts); return { p, t }; };

  it('is the whole street where no lift touches it (a street across the ramp, one beside it)', () => {
    const across = street([[40, -30], [40, 30]]);
    const out = offLifts(across.p, across.t, at);
    expect(out).toHaveLength(1);
    expect(out[0]!.p).toEqual(across.p);
    expect(out[0]!.from).toBeUndefined();
    expect(out[0]!.to).toBeUndefined();
    const beside = street([[0, 12], [100, 12]]);
    expect(offLifts(beside.p, beside.t, at)[0]!.p).toEqual(beside.p);
  });

  it('is only what lies beyond the foot of a ramp the street runs along: it starts where the lift ends, at the lift\'s height there', () => {
    const along = street([[-40, 0], [220, 0]]);
    const out = offLifts(along.p, along.t, at);
    // the street runs on past the ramp's start (where a deck would be), then along the ramp (left out), then on beyond the foot
    expect(out.length).toBe(2);
    const [before, beyond] = out as [typeof out[0], typeof out[0]];
    expect(before.to).toBeGreaterThan(105.5);
    expect(Math.max(...before.p.map((q) => q[0]))).toBeLessThan(1);
    expect(beyond.from).toBeCloseTo(100.05, 0);
    const first = beyond.p[0]!;
    // the lift reaches half a segment beyond its last point (2.5 m): the slab starts there
    expect(first[0]).toBeGreaterThan(100);
    expect(first[0]).toBeLessThan(104);
    expect(beyond.p[beyond.p.length - 1]![0]).toBeCloseTo(220);
    // no point of any stretch is on the lift
    for (const st of out) st.p.forEach(([x, y], i) => { if (x > 3 && x < 100) throw new Error(`a point on the ramp: ${x},${y} ${i}`); });
  });

  it('a street the lift crosses at an angle is not carried by it', () => {
    const slant = street([[0, -50], [100, 50]]);
    expect(offLifts(slant.p, slant.t, at)).toHaveLength(1);
  });

  it('leaves nothing where the street is only the ramp, and drops a stretch of one point', () => {
    const only = street([[5, 0], [95, 0]]);
    expect(offLifts(only.p, only.t, at)).toHaveLength(0);
  });
});

describe('the top of a slab that meets a ramp', () => {
  const p = [[0, 0], [6, 0], [12, 0], [18, 0]] as XY[];
  const g = [100, 100, 100, 100];
  it('is the street\'s own height over the ground where no ramp is', () => {
    blendTops(p, g, ROAD_TOP).forEach((z) => expect(z).toBeCloseTo(100 + ROAD_TOP));
  });
  it('comes from the lift\'s height at its start to its own over FOOT_BLEND_M: no step at the foot of a ramp', () => {
    const z = blendTops(p, g, ROAD_TOP, 100.05);
    expect(z[0]).toBeCloseTo(100.05);
    for (let i = 1; i < z.length; i++) expect(z[i]!).toBeGreaterThanOrEqual(z[i - 1]! - 1e-9);
    expect(z[3]).toBeCloseTo(100 + ROAD_TOP);
    expect(FOOT_BLEND_M).toBeLessThanOrEqual(18);
  });
  it('does the same at the end, and a ramp higher than the street comes down to it', () => {
    const z = blendTops(p, g, ROAD_TOP, undefined, 100.05);
    expect(z[3]).toBeCloseTo(100.05);
    expect(z[0]).toBeCloseTo(100 + ROAD_TOP);
    const high = blendTops(p, g, ROAD_TOP, 101);
    expect(high[0]).toBeCloseTo(101);
    expect(high[3]).toBeCloseTo(100 + ROAD_TOP);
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
  it('leaves out the pieces a ramp carries, the rest of the pattern where it was', () => {
    const out = new Soup();
    buildDashes(out, [[0, 0], [30, 0]], 'a', () => 100.12, C, (x) => x > 8);
    expect(Math.max(...xs(out))).toBeLessThanOrEqual(12.001);
    expect(Math.min(...xs(out))).toBeCloseTo(0);
  });
});

describe('lifts (what a ramp carries)', () => {
  const lifts = new LiftIndex([{ p: [[0, 0], [10, 0], [20, 0], [30, 0]], z: [106, 105.4, 104.8, 104.2], half: 4 }]);
  it('gives the ramp height to a road that runs along the ramp, between its points', () => {
    expect(lifts.at(15, 1, 1, 0)).toBeCloseTo(105.1);
    expect(lifts.at(15, 1, -1, 0)).toBeCloseTo(105.1);
  });
  it('leaves a road that crosses it or runs beside it', () => {
    expect(lifts.at(15, 0, 0, 1)).toBeUndefined();
    expect(lifts.at(15, 6, 1, 0)).toBeUndefined();
    expect(lifts.at(60, 0, 1, 0)).toBeUndefined();
  });
  it('says whether any lift holds a place when asked without a heading', () => {
    expect(lifts.at(15, 0)).toBeCloseTo(105.1);
    expect(lifts.at(15, 6)).toBeUndefined();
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
