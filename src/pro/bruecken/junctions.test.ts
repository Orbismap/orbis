import { describe, expect, it } from 'vitest';
import { DEFAULT_PALETTE as C, Soup, type XY } from './deck';
import { buildJunction, findJunctions, leftOf, type Junction, type JunctionStreet } from './junctions';

let next = 0;
const street = (p: XY[], o: { half?: number; level?: number; z?: (x: number, y: number) => number } = {}): JunctionStreet => ({ id: next++, p, top: p.map(([x, y]) => o.z?.(x, y) ?? 0), half: o.half ?? 3, level: o.level ?? 0 });
const ids = (...s: JunctionStreet[]) => { s.forEach((v, i) => { v.id = i; }); return s; };
const area = (r: readonly XY[]) => r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]!; return a + (p[0] * q[1] - q[0] * p[1]) / 2; }, 0);
const mouths = (j: Junction) => j.ring.flatMap((p, i) => (j.kerb[i] ? [] : [[p, j.ring[(i + 1) % j.ring.length]!] as const]));
const near = (j: Junction, x: number, y: number) => Math.min(...j.ring.map((p) => Math.hypot(p[0] - x, p[1] - y)));

describe('a T junction', () => {
  const found = findJunctions(ids(street([[-60, 0], [0, 0], [60, 0]]), street([[0, 0], [0, 60]])));
  const j = found.list[0]!;
  it('is one anticlockwise surface with a mouth per arm, each as wide as its road', () => {
    expect(found.list).toHaveLength(1);
    expect(j.arms).toBe(3);
    expect(area(j.ring)).toBeGreaterThan(0);
    expect(mouths(j)).toHaveLength(3);
    for (const [a, b] of mouths(j)) expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeCloseTo(6, 5);
  });
  it('cuts every road back to its mouth: the edges meet 3 m out, and the corner radius further', () => {
    const side = leftOf([[0, 0], [0, 60]], found.cuts.get(1)!);
    expect(side).toHaveLength(1);
    expect(side[0]!.p[0]![1]).toBeCloseTo(3 + 3.6, 5);
    expect(side[0]!.cutStart).toBe(true);
    expect(side[0]!.cutEnd).toBe(false);
    const through = leftOf([[-60, 0], [0, 0], [60, 0]], found.cuts.get(0)!);
    expect(through).toHaveLength(2);
  });
  it('rounds the kerb corners: no point in the sharp corner where the edges meet', () => {
    expect(near(j, 3, 3)).toBeGreaterThan(0.7);
    expect(near(j, -3, 3)).toBeGreaterThan(0.7);
    expect(near(j, 3, 3)).toBeLessThan(2.5);
  });
});

describe('heights', () => {
  const z = (x: number, y: number) => 10 + 0.05 * x + 0.02 * y;
  const found = findJunctions(ids(street([[-60, 0], [0, 0]], { z }), street([[0, 0], [60, 0]], { z }), street([[0, 0], [0, 60]], { z })));
  const j = found.list[0]!;
  it('takes the height of every arm at its mouth, level across', () => {
    for (const [a, b] of mouths(j)) {
      const i = j.ring.indexOf(a), k = j.ring.indexOf(b);
      expect(j.z[i]).toBeCloseTo(j.z[k]!, 6);
      expect(j.z[i]).toBeCloseTo(z((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), 6);
    }
  });
  it('answers for a place inside it and not outside, nor for another level', () => {
    expect(found.at(0, 0, 0)).toBeGreaterThan(9.5);
    expect(found.at(0, 0, 1)).toBeUndefined();
    expect(found.at(40, 20, 0)).toBeUndefined();
  });
  it('builds a surface that closes on its outline and a kerb that stays off the mouths', () => {
    const out = new Soup();
    buildJunction(out, j, () => 0, C.road, C.groundKerb);
    expect(out.pos.length).toBeGreaterThan(0);
    for (let i = 0; i < j.ring.length; i++) {
      const hit = out.pos.some((v, k) => k % 3 === 0 && Math.abs(v - j.ring[i]![0]) < 1e-6 && Math.abs(out.pos[k + 1]! - j.ring[i]![1]) < 1e-6 && Math.abs(out.pos[k + 2]! - j.z[i]!) < 1e-6);
      expect(hit).toBe(true);
    }
  });
});

describe('what is a junction', () => {
  it('is none where a road goes on at the same width, nor where roads of two levels cross', () => {
    expect(findJunctions(ids(street([[-40, 0], [0, 0]]), street([[0, 0], [40, 1]]))).list).toHaveLength(0);
    expect(findJunctions(ids(street([[-40, 0], [0, 0], [40, 0]]), street([[0, -40], [0, 0], [0, 40]], { level: 1 }))).list).toHaveLength(0);
  });
  it('is a taper where the width changes', () => {
    const f = findJunctions(ids(street([[-40, 0], [0, 0]], { half: 4 }), street([[0, 0], [40, 0]], { half: 2.5 })));
    expect(f.list).toHaveLength(1);
    expect(mouths(f.list[0]!).map(([a, b]) => Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]))).sort()).toEqual([5, 8]);
    expect(Math.max(...f.list[0]!.ring.map((p) => p[0])) - Math.min(...f.list[0]!.ring.map((p) => p[0]))).toBeGreaterThan(9);
  });
  it('fills a sharp bend', () => {
    expect(findJunctions(ids(street([[-40, 0], [0, 0]]), street([[0, 0], [0, 40]]))).list).toHaveLength(1);
  });
  it('is one where two dual carriageways cross, with the short roads between inside it', () => {
    const f = findJunctions(ids(
      street([[-60, 0], [0, 0], [9, 0], [70, 0]]), street([[-60, 9], [0, 9], [9, 9], [70, 9]]),
      street([[0, -60], [0, 0], [0, 9], [0, 70]]), street([[9, -60], [9, 0], [9, 9], [9, 70]]),
    ));
    expect(f.list).toHaveLength(1);
    expect(f.list[0]!.arms).toBe(8);
    expect(f.at(4.5, 4.5, 0)).toBeDefined();
    for (const id of [0, 1, 2, 3]) expect(leftOf(id < 2 ? [[-60, id * 9], [0, id * 9], [9, id * 9], [70, id * 9]] : [[(id - 2) * 9, -60], [(id - 2) * 9, 0], [(id - 2) * 9, 9], [(id - 2) * 9, 70]], f.cuts.get(id)!)).toHaveLength(2);
  });
  it('takes ways that lie on each other for one: no junction at every shared point, one mouth where they reach a junction', () => {
    const line: XY[] = [[0, 0], [6, 0], [12, 0], [18, 0]];
    expect(findJunctions(ids(street(line), street(line))).list).toHaveLength(0);
    const f = findJunctions(ids(street([[-60, 0], [0, 0], [60, 0]]), street([[0, 0], [60, 0]]), street([[0, 0], [0, 60]])));
    expect(f.list).toHaveLength(1);
    expect(mouths(f.list[0]!)).toHaveLength(3);
    expect(f.cuts.get(1)).toHaveLength(1);
  });
  it('keeps two junctions apart that have room between them', () => {
    const f = findJunctions(ids(street([[-60, 0], [0, 0], [50, 0], [110, 0]]), street([[0, 0], [0, 60]]), street([[50, 0], [50, 60]])));
    expect(f.list).toHaveLength(2);
  });
});

describe('streets that cross without a point in common', () => {
  it('meet in a junction, with every road cut back at its place along it', () => {
    const found = findJunctions(ids(street([[-60, 0], [60, 0]]), street([[0, -60], [0, 60]])));
    expect(found.list).toHaveLength(1);
    expect(found.list[0]!.arms).toBe(4);
    const left = leftOf([[-60, 0], [60, 0]], found.cuts.get(0)!);
    expect(left).toHaveLength(2);
    expect(left[0]!.p[1]![0]).toBeCloseTo(-6.6, 5);
  });

  it('stay apart at another height', () => {
    expect(findJunctions(ids(street([[-60, 0], [60, 0]]), street([[0, -60], [0, 60]], { z: () => 5 }))).list).toHaveLength(0);
  });

  // a side road over one carriageway into the other, as the tiles have it at 52.5183 N 13.4096 E
  it('leave no road lying over the middle of the side road', () => {
    const minor: XY[] = [[-44.8, 59.1], [-25.4, 35.6], [-13.3, 20.7], [20.5, -21]];
    const found = findJunctions(ids(
      street([[43.6, 12.8], [28.6, 1.1], [18.4, -7], [7.5, -15.7], [-3.4, -24.5], [-20.6, -38.6]], { half: 3.6 }),
      street([[-49, -78.3], [-18.5, -52.8], [20.5, -21]], { half: 3.6 }),
      street([[20.5, -21], [55.6, 6.9]], { half: 3.6 }),
      street(minor, { half: 2.5 }),
    ));
    expect(found.skipped).toHaveLength(0);
    // where the two lines cross, and halfway on to the other carriageway
    expect(found.at(12.3, -10.9, 0)).toBeDefined();
    expect(found.at(16.4, -16, 0)).toBeDefined();
  });
});

describe('roads that leave a node nearly the same way', () => {
  it('run apart as far as their edges meet, and the others run into each other in a curve', () => {
    const found = findJunctions(ids(street([[-60, 0], [0, 0], [60, 0]]), street([[0, 0], [60, 20]], { half: 2 })));
    expect(found.list).toHaveLength(1);
    expect(found.forks).toHaveLength(0);
    // the two edges meet about 15 m out: asphalt up to there, ground in the wedge beyond
    expect(found.at(8, 2.8, 0)).toBeDefined();
    expect(found.at(18, 3.4, 0)).toBeUndefined();
    expect(mouths(found.list[0]!)).toHaveLength(3);
  });
  it('keep a round patch where they are too short to run apart', () => {
    const found = findJunctions(ids(street([[-60, 0], [0, 0], [60, 0]]), street([[0, 0], [9, 3]], { half: 2 })));
    expect(found.list).toHaveLength(0);
    expect(found.cuts.size).toBe(0);
    expect(found.forks).toHaveLength(1);
    expect(found.forks[0]).toMatchObject({ at: [0, 0], half: 3 });
  });
  it('are a junction where the slip road leaves squarely', () => {
    expect(findJunctions(ids(street([[-60, 0], [0, 0], [60, 0]]), street([[0, 0], [45, 60]]))).forks).toHaveLength(0);
  });
});

describe('two carriageways side by side, joined by a short road', () => {
  const found = findJunctions(ids(street([[0, -40], [0, 0], [0, 40]], { half: 3.6 }), street([[13.8, -40], [13.8, 0], [13.8, 40]], { half: 3.6 }), street([[-40, 0], [0, 0], [13.8, 0]], { half: 2.5 })));
  it('are one surface that is as wide as the joining road between them, not pinched to a point', () => {
    expect(found.list).toHaveLength(1);
    expect(found.skipped).toHaveLength(0);
    for (const x of [4, 6.9, 10]) for (const y of [-2.4, 0, 2.4]) expect(found.at(x, y, 0)).toBeDefined();
    // the ground between the carriageways stays outside it
    expect(found.at(6.9, 4, 0)).toBeUndefined();
    expect(found.at(6.9, -4, 0)).toBeUndefined();
  });
});
