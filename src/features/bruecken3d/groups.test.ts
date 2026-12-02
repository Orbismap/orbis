import { describe, expect, it } from 'vitest';
import type { BridgeSample } from '../../ext/types';
import { bridgeGroups, hash64, memberKey } from './groups';

const LAT = 52.5;
/** metres to degrees at this latitude */
const east = (m: number) => m / (111_320 * Math.cos((LAT * Math.PI) / 180));
const north = (m: number) => m / 111_320;
/** a straight bridge from (x0, y) to (x1, y), in metres from [13, 52.5] */
const bridge = (id: string, x0: number, x1: number, y: number, o: Partial<BridgeSample> = {}): BridgeSample => ({
  id, group: '', line: [[13 + east(x0), LAT + north(y)], [13 + east((x0 + x1) / 2), LAT + north(y)], [13 + east(x1), LAT + north(y)]], kind: 'road', widthM: 8, layer: 1, mid: '', tunnel: false,
  portals: [false, false], grounded: [false, false], joins: [[], []], needs: [], approach: [null, null], area: null, ...o,
});
const ids = (g: { members: BridgeSample[] }[]) => g.map((x) => x.members.map((m) => m.id).sort());

describe('bridgeGroups', () => {
  it('puts pieces that meet end to end in one group', () => {
    const a = bridge('a', 0, 200, 0, { joins: [[], [{ id: 'b', end: 0 }]] }), b = bridge('b', 200, 400, 0, { joins: [[{ id: 'a', end: 1 }], []] });
    expect(ids(bridgeGroups([a, b]))).toEqual([['a', 'b']]);
  });
  it('puts the two carriageways side by side, and a sidewalk beside the road, in one group, but not bridges far apart', () => {
    const north = bridge('n', 0, 300, 7), south = bridge('s', 0, 300, -7);
    const walk = bridge('w', 0, 300, 14, { kind: 'path', widthM: 2.8 });
    const far = bridge('f', 0, 300, 150);
    expect(ids(bridgeGroups([north, south, walk, far])).map((g) => g.join())).toEqual(expect.arrayContaining(['f', 'n,s,w']));
    expect(bridgeGroups([north, south, walk, far])).toHaveLength(2);
  });
  it('puts a deck over another in one group (they clear each other), and keeps a railway away from a road it only runs beside', () => {
    const low = bridge('low', 0, 300, 0), high: BridgeSample = { ...bridge('high', 0, 300, 0), layer: 2, line: [[13 + east(150), LAT + north(-100)], [13 + east(150), LAT + north(100)]] };
    expect(bridgeGroups([low, high])).toHaveLength(1);
    const rail = bridge('rail', 0, 300, 16, { kind: 'rail', widthM: 4.6 });
    expect(bridgeGroups([low, rail])).toHaveLength(2);
  });
  it('leaves a bridge alone that runs across another at a distance, and a tunnel is a group of its own', () => {
    const a = bridge('a', 0, 100, 0), b = bridge('b', 0, 100, 60), t = bridge('t', 0, 100, 0, { tunnel: true, layer: -1 });
    expect(bridgeGroups([a, b, t])).toHaveLength(3);
  });
  it('comes out the same whatever order the bridges come in: the same groups, members in the same order, the same ids', () => {
    const list = [bridge('a', 0, 300, 7), bridge('b', 0, 300, -7), bridge('c', 0, 300, 400), bridge('d', 0, 50, 900), bridge('e', 0, 300, 14, { kind: 'path', widthM: 2.8 })];
    const forward = bridgeGroups(list), backward = bridgeGroups(list.slice().reverse());
    expect(backward.map((g) => g.id)).toEqual(forward.map((g) => g.id));
    expect(backward.map((g) => g.members.map(memberKey))).toEqual(forward.map((g) => g.members.map(memberKey)));
  });
  it('has an id of the geometry of its members: another line, another id', () => {
    const [a] = bridgeGroups([bridge('a', 0, 300, 0)]);
    const [b] = bridgeGroups([bridge('a', 0, 301, 0)]);
    expect(a!.id).not.toBe(b!.id);
    // the id of the sample is not part of it
    expect(bridgeGroups([bridge('other', 0, 300, 0)])[0]!.id).toBe(a!.id);
    expect(a!.id).toMatch(/^[0-9a-f]{16}$/);
    expect(hash64('x')).not.toBe(hash64('y'));
  });
});
