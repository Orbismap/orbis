import { describe, expect, it } from 'vitest';
import { DEFAULT_PALETTE as C, Soup, type XY } from './deck';
import { buildDashes, buildSteps, buildStreet, inclined, KERB_W, kerbNear, LiftIndex, railSides, streetLine, SurfaceIndex, stairLevel } from './roads';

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
    // flat, and reaching a little beyond its points: it overlaps what it meets, no gap
    expect(Math.max(...xs(out))).toBeGreaterThan(10);
    expect(Math.max(...xs(out))).toBeLessThan(10.5);
    expect(Math.min(...xs(out))).toBeLessThan(0);
    expect(Math.min(...xs(out))).toBeGreaterThan(-0.5);
  });

  it('a round end only where it is asked for: a dead end reaches half a width beyond its point, a flat one does not', () => {
    const [dead, flat] = [new Soup(), new Soup()];
    const input = { p: [[0, 0], [10, 0]] as XY[], top: [100.12, 100.12], ground: [100, 100], half: 3, kerb: true, surface: C.road };
    buildStreet(dead, { ...input, caps: [true, false] }, C);
    buildStreet(flat, { ...input, caps: [false, false] }, C);
    expect(Math.min(...xs(dead))).toBeLessThan(-2.9);
    expect(Math.min(...xs(flat))).toBeGreaterThan(-0.5);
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

describe('the lifts under a street', () => {
  /** a ramp along the x axis from x = 0 (the deck's end, 6 m up) down to its foot at x = 100, points every 4 m as the build samples one, 4 m wide each side */
  const xsRamp = Array.from({ length: 26 }, (_, i) => i * 4);
  const ramp = { p: xsRamp.map((x): XY => [x, 0]), z: xsRamp.map((x) => 106 - (5.95 * x) / 100), half: 4 };
  const lifts = new LiftIndex([ramp]);

  it('gives the ramp\'s height to a street that runs along it, none to one across it or beside it', () => {
    expect(lifts.at(40, 0, 1, 0)).toBeCloseTo(106 - (5.95 * 40) / 100, 1);
    expect(lifts.at(40, 0, 0, 1)).toBeUndefined();
    expect(lifts.at(40, 12, 1, 0)).toBeUndefined();
  });
  it('answers only for its tag where one is asked for (the layer of a deck)', () => {
    const decks = new LiftIndex([{ p: [[0, 0], [20, 0]], z: [30, 31], half: 4, tag: 1 }, { p: [[0, 0], [20, 0]], z: [40, 41], half: 4, tag: 2 }]);
    expect(decks.at(10, 0, 1, 0, 1)).toBeCloseTo(30.5);
    expect(decks.at(10, 0, 1, 0, 2)).toBeCloseTo(40.5);
    expect(decks.at(10, 0, 1, 0)).toBeCloseTo(40.5);
  });
});

describe('the surfaces of the streets', () => {
  it('finds the highest surface at a place, or the highest one that is accepted', () => {
    const s = new SurfaceIndex();
    s.add(0, [[0, 0], [20, 0]], [100, 100], 3);
    s.add(1, [[0, 0], [20, 0]], [110, 110], 3);
    expect(s.at(10, 0)?.id).toBe(1);
    expect(s.at(10, 0, 0, -1, (id) => id === 0)?.z).toBeCloseTo(100);
    expect(s.at(10, 0, 0, -1, (_, z) => z < 105)?.id).toBe(0);
    expect(s.at(10, 9)).toBeUndefined();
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

describe('a flight up a hill', () => {
  const s = [0, 1, 2, 3, 4];
  it('keeps the straight slope where the ground does', () => {
    expect(stairLevel(s, [0, 1.1, 2, 2.9, 4], 0, 4)(2)).toBe(2);
  });
  it('follows the ground where it bulges or sags, climbing all the way', () => {
    const bulge = stairLevel(s, [0, 2.5, 3.5, 3.9, 4], 0, 4);
    expect(bulge(1)).toBeCloseTo(2.5, 9);
    const sag = stairLevel(s, [4, 2, 2.4, 0.5, 0], 4, 0);
    for (let d = 0.5; d <= 4; d += 0.5) expect(sag(d)).toBeLessThanOrEqual(sag(d - 0.5) + 1e-9);
    expect(sag(0)).toBe(4);
    expect(sag(4)).toBe(0);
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
