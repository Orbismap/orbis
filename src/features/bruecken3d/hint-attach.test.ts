import { describe, expect, it } from 'vitest';
import { tileOf } from '../../data/tilePoints';
import type { BridgeSample } from '../../ext/types';
import type { LngLat } from './chains';
import { attachHints, stepHintsOf } from './hint-attach';
import { bridgeGroups, memberKey } from './groups';
import type { HintArea, HintTile } from './hints';
import { tilesOfGroup } from './tiles';

const LNG = 13.4, LAT = 52.5, KX = 111_320 * Math.cos((LAT * Math.PI) / 180);
const at = (x: number, y: number): LngLat => [LNG + x / KX, LAT + y / 111_320];
const line = (...pts: [number, number][]) => pts.map(([x, y]) => at(x, y));
const rect = (x0: number, y0: number, x1: number, y1: number) => line([x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]);
const TILE = tileOf(LNG, LAT, 14);
const piece = (l: LngLat[], o: Partial<BridgeSample> = {}): BridgeSample => ({
  id: `b${l[0]![0]}`, group: '', line: l, kind: 'road', widthM: 8, layer: 1, mid: '', tunnel: false, portals: [false, false], grounded: [true, true], joins: [[], []], needs: [], approach: [null, null], area: null, ...o,
});
const tile = (o: Partial<HintTile> = {}): HintTile => ({ areas: [], lines: [], steps: [], ...o });
const outline = (key: string, ring: LngLat[], o: Partial<HintArea> = {}): HintArea => ({ key, ring, tile: TILE, ...o });

describe('attachHints', () => {
  it('puts the outline a piece lies in on it, with its height, structure and support', () => {
    const b = piece(line([0, 0], [100, 0]));
    attachHints([b], [tile({ areas: [outline('w9', rect(-5, -10, 105, 10), { height: 12, structure: 'arch', support: 'pier' })] })]);
    expect(b.hints?.outline?.id).toBe('w9');
    expect(b.hints?.outline?.rings).toHaveLength(1);
    expect(b.hints?.outline?.tiles).toContainEqual(TILE);
    expect(b.hints).toMatchObject({ height: 12, structure: 'arch', support: 'pier' });
  });
  it('takes the larger clearance of the ways it runs along (a way cut at a tile edge comes twice), and their structure before the outline\'s', () => {
    const b = piece(line([0, 0], [100, 0]));
    attachHints([b], [
      tile({ areas: [outline('w9', rect(-5, -10, 105, 10), { structure: 'beam' })], lines: [{ line: line([0, 0], [60, 0]), structure: 'truss', clearance: 9 }] }),
      tile({ lines: [{ line: line([50, 0], [100, 0]), structure: 'truss', clearance: 11 }] }),
    ]);
    expect(b.hints?.clearance).toBe(11);
    expect(b.hints?.structure).toBe('truss');
  });
  it('leaves a piece with no hint without a `hints` field, tunnels too', () => {
    const b = piece(line([0, 500], [100, 500])), t = piece(line([0, 0], [100, 0]), { tunnel: true });
    attachHints([b, t], [tile({ areas: [outline('w9', rect(-5, -10, 105, 10))] })]);
    expect('hints' in b).toBe(false);
    expect('hints' in t).toBe(false);
  });
  it('gives the same whatever order the hints come in', () => {
    const areas = [outline('w1', rect(-5, -10, 55, 10), { height: 3 }), outline('w1', rect(50, -10, 105, 10), { tile: [TILE[0] + 1, TILE[1]], height: 3 }), outline('w2', rect(-5, -10, 105, 10), { layer: 5 })];
    const lines = [{ line: line([0, 0], [100, 0]), clearance: 4 }, { line: line([0, 0.5], [100, 0.5]), clearance: 6 }];
    const a = piece(line([0, 0], [100, 0])), b = piece(line([0, 0], [100, 0]));
    attachHints([a], [tile({ areas, lines })]);
    attachHints([b], [tile({ areas: areas.slice().reverse(), lines: lines.slice().reverse() })]);
    expect(b.hints).toEqual(a.hints);
  });
});

describe('groups with hints', () => {
  it('puts the pieces under one outline in one group, however far apart they lie', () => {
    const a = piece(line([0, 0], [100, 0]), { id: 'a', grounded: [false, false] }), b = piece(line([0, 300], [100, 300]), { id: 'b', grounded: [false, false] });
    expect(bridgeGroups([a, b])).toHaveLength(2);
    a.hints = { outline: { id: 'w1', rings: [], tiles: [] } };
    b.hints = { outline: { id: 'w1', rings: [], tiles: [] } };
    const g = bridgeGroups([b, a]);
    expect(g).toHaveLength(1);
    expect(g[0]!.members).toHaveLength(2);
  });
  it('does not join pieces under different outlines, nor tunnels', () => {
    const a = piece(line([0, 0], [100, 0]), { id: 'a' }), b = piece(line([0, 300], [100, 300]), { id: 'b' });
    a.hints = { outline: { id: 'w1', rings: [], tiles: [] } };
    b.hints = { outline: { id: 'w2', rings: [], tiles: [] } };
    expect(bridgeGroups([a, b])).toHaveLength(2);
  });
  it('a key is what it was without hints, and another with them', () => {
    const b = piece(line([0, 0], [100, 0]));
    const plain = memberKey(b);
    expect(plain).toBe(`road|1|8|${b.line.map((c) => `${Math.round(c[0] * 1e7)},${Math.round(c[1] * 1e7)}`).join(' ')}`);
    expect(memberKey({ ...b, hints: { clearance: 5 } })).not.toBe(plain);
    expect(memberKey({ ...b, hints: { clearance: 6 } })).not.toBe(memberKey({ ...b, hints: { clearance: 5 } }));
  });
  it('stand on the tiles the outline reaches', () => {
    const b = piece(line([0, 0], [100, 0]));
    const far: [number, number] = [TILE[0] + 3, TILE[1]];
    expect(tilesOfGroup([b])).not.toContainEqual(far);
    b.hints = { outline: { id: 'w1', rings: [], tiles: [TILE, far] } };
    expect(tilesOfGroup([b])).toContainEqual(far);
  });
});

describe('stepHintsOf', () => {
  const flight = { line: line([0, 0.3], [10, 0.3]), stepCount: 14, incline: 'up' as const, handrail: 'left' as const, ramp: true as const };
  it('gives what the hint tiles say of a flight along the line of the network', () => {
    expect(stepHintsOf(line([0, 0], [10, 0]), 0, [tile({ steps: [flight] })])).toEqual({ stepCount: 14, incline: 'up', handrail: 'left', ramp: true });
  });
  it('turns the incline round for a line that runs against the hint, and leaves the handrail (as seen going up) as it is', () => {
    expect(stepHintsOf(line([10, 0], [0, 0]), 0, [tile({ steps: [flight] })])).toEqual({ stepCount: 14, incline: 'down', handrail: 'left', ramp: true });
  });
  it('says nothing of a flight the hint tiles do not list', () => {
    expect(stepHintsOf(line([0, 50], [10, 50]), 0, [tile({ steps: [flight] })])).toBeUndefined();
    expect(stepHintsOf(line([0, 0], [10, 0]), 0, [tile()])).toBeUndefined();
  });
});
