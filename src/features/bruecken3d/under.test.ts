import { describe, expect, it } from 'vitest';
import type { LngLat } from './chains';
import { endKey } from './chains';
import { approachAt, bridgeNeeds, CLEARANCE, frameAt, insideArea, LineIndex, segmentHit, waterClearance, waterIndex, wetStretches } from './under';

const { kx, ky } = frameAt(52);
/** a point x metres east and y north of (13, 52) */
const at = (x: number, y = 0): LngLat => [13 + x / kx, 52 + y / ky];
/** a water area from x0 to x1 metres east, 200 m across */
const water = (x0: number, x1: number) => [[at(x0, -100), at(x1, -100), at(x1, 100), at(x0, 100), at(x0, -100)]];

describe('waterClearance', () => {
  it('grows with the length of the water: a canal low, a strait high', () => {
    expect(waterClearance(20)).toBeLessThan(5);
    expect(waterClearance(300)).toBeGreaterThan(15);
    expect(waterClearance(2000)).toBeGreaterThan(60);
    expect(waterClearance(1e6)).toBe(66);
  });
});

describe('segmentHit / insideArea', () => {
  it('finds where two segments cross, not where they only meet', () => {
    expect(segmentHit(0, 0, 10, 0, 5, -5, 5, 5)).toBeCloseTo(0.5);
    expect(segmentHit(0, 0, 10, 0, 10, 0, 10, 5)).toBeNull();
  });
  it('knows inside from outside, holes included', () => {
    const outer = water(0, 100)[0]!;
    const hole = [at(40, -10), at(60, -10), at(60, 10), at(40, 10), at(40, -10)];
    expect(insideArea(at(20), [outer])).toBe(true);
    expect(insideArea(at(50), [outer, hole])).toBe(false);
    expect(insideArea(at(150), [outer])).toBe(false);
  });
});

describe('wetStretches', () => {
  it('finds the stretch of a line over water', () => {
    const w = wetStretches([at(0), at(300)], waterIndex([water(100, 200)]), kx, ky);
    expect(w).toHaveLength(1);
    expect(w[0]![0]).toBeGreaterThan(95);
    expect(w[0]![1]).toBeLessThan(205);
  });
  it('joins two stretches of water across a short dry gap (a pier island)', () => {
    expect(wetStretches([at(0), at(400)], waterIndex([water(50, 150), water(165, 300)]), kx, ky)).toHaveLength(1);
  });
});

describe('bridgeNeeds', () => {
  it('needs headroom around a road it crosses', () => {
    const under = new LineIndex([{ line: [at(50, -30), at(50, 30)], clr: CLEARANCE.road }], kx, ky);
    const needs = bridgeNeeds([{ id: 'a', line: [at(0), at(100)], joins: [[], []] }], under, null, kx, ky).get('a')!;
    expect(needs).toHaveLength(1);
    expect(needs[0]!.on).toBe('line');
    expect(needs[0]!.from).toBeLessThan(50);
    expect(needs[0]!.to).toBeGreaterThan(50);
    expect(needs[0]!.clr).toBe(CLEARANCE.road);
  });
  it('asks for none over the road that goes on at an abutment, a hair inside the end', () => {
    const under = new LineIndex([{ line: [at(99.7, -5), at(100.1, 5)], clr: CLEARANCE.road }], kx, ky);
    expect(bridgeNeeds([{ id: 'a', line: [at(0), at(100)], joins: [[], []] }], under, null, kx, ky).get('a')).toHaveLength(0);
    // where the bridge goes on in another piece, a road may well pass under the joint
    expect(bridgeNeeds([{ id: 'a', line: [at(0), at(100)], joins: [[], [{ id: 'b', end: 0 }]] }], under, null, kx, ky).get('a')).toHaveLength(1);
  });
  it('counts water that runs on from one piece of a bridge into the next as one stretch', () => {
    const w = waterIndex([water(100, 1700)]);
    const pieces = [
      { id: 'a', line: [at(0), at(900)], joins: [[], [{ id: 'b', end: 0 as const }]] },
      { id: 'b', line: [at(900), at(1800)], joins: [[{ id: 'a', end: 1 as const }], []] },
    ];
    const out = bridgeNeeds(pieces, null, w, kx, ky);
    const clr = out.get('a')!.find((n) => n.on === 'water')!.clr;
    expect(clr).toBeCloseTo(waterClearance(1600), 0);
    expect(out.get('b')!.find((n) => n.on === 'water')!.clr).toBeCloseTo(clr, 6);
  });
});

describe('approachAt', () => {
  it('follows the road that goes on straight from a bridge end, not the side street', () => {
    const end = at(100);
    const straight = [end, at(200), at(300)];
    const side = [end, at(100, 100)];
    const ground = new Map([[`${Math.round(end[0] * 1e7)},${Math.round(end[1] * 1e7)}`, [side, straight]]]);
    const road = approachAt([at(0), end], 1, ground, kx, ky)!;
    expect(road[road.length - 1]).toEqual(at(300));
  });
  it('goes on across the nodes where the road is split into several ways, and stops at the end of another bridge', () => {
    const k = (p: readonly number[]) => endKey(p as [number, number]);
    const end = at(100);
    const first = [end, at(150)], second = [at(150), at(200)], third = [at(200), at(250)];
    const ground = new Map<string, [number, number][][]>();
    for (const g of [first, second, third]) for (const p of [g[0]!, g[g.length - 1]!]) (ground.get(k(p)) ?? ground.set(k(p), []).get(k(p))!).push(g);
    expect(approachAt([at(0), end], 1, ground, kx, ky)!.at(-1)).toEqual(at(250));
    // a bridge starts at 200: the ramp ends there
    expect(approachAt([at(0), end], 1, ground, kx, ky, new Set([k(at(200))]))!.at(-1)).toEqual(at(200));
  });
});
