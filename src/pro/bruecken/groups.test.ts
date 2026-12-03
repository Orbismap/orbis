import { describe, expect, it } from 'vitest';
import type { BridgeSample } from '../../ext/types';
import { bridgeGroups, SOLVER_VERSION } from './groups';

const bridge = (id: string, group: string, x: number, o: Partial<BridgeSample> = {}): BridgeSample => ({
  id, group, line: [[13 + x * 1e-4, 52.5], [13 + x * 1e-4 + 0.002, 52.5]], kind: 'road', widthM: 8, layer: 1, mid: '', tunnel: false,
  portals: [false, false], grounded: [true, true], joins: [[], []], needs: [], approach: [null, null], area: null, ...o,
});

describe('bridgeGroups (solver)', () => {
  it('groups the bridges by the group the base gave them, and leaves the tunnels out', () => {
    const groups = bridgeGroups([bridge('a', 'g1', 0), bridge('b', 'g1', 1), bridge('c', 'g2', 50), bridge('t', 'g3', 0, { tunnel: true })]);
    expect(groups.map((g) => g.members.map((m) => m.id).sort())).toEqual(expect.arrayContaining([['a', 'b'], ['c']]));
    expect(groups).toHaveLength(2);
  });
  it('orders the members and the groups by what they are, not by when they came', () => {
    const list = [bridge('a', 'g1', 0), bridge('b', 'g1', 1), bridge('c', 'g2', 50), bridge('d', 'g2', 51)];
    const forward = bridgeGroups(list), backward = bridgeGroups(list.slice().reverse());
    expect(backward.map((g) => g.key)).toEqual(forward.map((g) => g.key));
    expect(backward.map((g) => g.members.map((m) => m.id))).toEqual(forward.map((g) => g.members.map((m) => m.id)));
  });
  it('does not depend on ids, but on everything the solution depends on', () => {
    const key = (b: BridgeSample) => bridgeGroups([b])[0]!.key;
    const base = bridge('a', 'g', 0);
    expect(key(bridge('renamed', 'g', 0))).toBe(key(base));
    expect(key(bridge('a', 'g', 1))).not.toBe(key(base));
    expect(key(bridge('a', 'g', 0, { layer: 2 }))).not.toBe(key(base));
    expect(key(bridge('a', 'g', 0, { grounded: [true, false] }))).not.toBe(key(base));
    expect(key(bridge('a', 'g', 0, { needs: [{ from: 10, to: 30, clr: 4.7, on: 'line' }] }))).not.toBe(key(base));
    // the ramps' roads and the centre line pattern do not go into the heights
    expect(key(bridge('a', 'g', 0, { mid: 'b', approach: [[[13, 52.5], [13.001, 52.5]], null] }))).toBe(key(base));
  });
  it('has the hints in the key, and a version of the solver that is not the one before them', () => {
    const key = (b: BridgeSample) => bridgeGroups([b])[0]!.key;
    const base = bridge('a', 'g', 0);
    const hinted = (h: NonNullable<BridgeSample['hints']>) => bridge('a', 'g', 0, { hints: h });
    expect(key(hinted({ clearance: 12 }))).not.toBe(key(base));
    expect(key(hinted({ clearance: 13 }))).not.toBe(key(hinted({ clearance: 12 })));
    expect(key(hinted({ height: 12 }))).not.toBe(key(hinted({ clearance: 12 })));
    expect(key(hinted({ structure: 'arch' }))).not.toBe(key(hinted({ structure: 'beam' })));
    expect(key(hinted({ support: 'pier' }))).not.toBe(key(base));
    const ring = (w: number): [number, number][] => [[13, 52.5], [13.001, 52.5], [13.001, 52.5 + w], [13, 52.5 + w], [13, 52.5]];
    expect(key(hinted({ outline: { id: 'w1', rings: [ring(0.0001)], tiles: [] } }))).not.toBe(key(hinted({ outline: { id: 'w1', rings: [ring(0.0002)], tiles: [] } })));
    // the tiles an outline stands on are for the base: they do not go into the heights
    expect(key(hinted({ outline: { id: 'w1', rings: [ring(0.0001)], tiles: [[1, 2]] } }))).toBe(key(hinted({ outline: { id: 'w1', rings: [ring(0.0001)], tiles: [[3, 4]] } })));
    expect(SOLVER_VERSION).toBeGreaterThanOrEqual(2);
  });
});
