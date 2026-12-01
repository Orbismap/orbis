import { describe, expect, it } from 'vitest';
import { endKey } from './chains';
import { bridgeLook, bridgeSamples, groundEnds } from './source';

const feature = (props: Record<string, unknown>, coordinates: number[][]) => ({ properties: props, geometry: { type: 'LineString', coordinates } });
const BOX: [number, number, number, number] = [13, 52, 13.01, 52.01];

describe('bridgeLook', () => {
  it('knows roads, paths and railways, and nothing else', () => {
    expect(bridgeLook({ class: 'primary' })?.kind).toBe('road');
    expect(bridgeLook({ class: 'path', subclass: 'footway' })?.kind).toBe('path');
    expect(bridgeLook({ class: 'rail' })?.kind).toBe('rail');
    expect(bridgeLook({ class: 'ferry' })).toBeNull();
  });
});

describe('bridgeSamples', () => {
  it('joins the pieces of a bridge cut at a tile border into one sample', () => {
    const a = feature({ class: 'primary', layer: 1 }, [[13.001, 52.001], [13.002, 52.001]]);
    const b = feature({ class: 'primary', layer: 1 }, [[13.002, 52.001], [13.003, 52.001]]);
    const out = bridgeSamples([a, b], BOX);
    expect(out).toHaveLength(1);
    expect(out[0]!.line).toHaveLength(3);
  });
  it('keeps bridges of different layers apart and leaves out those outside the box', () => {
    const low = feature({ class: 'primary', layer: 1 }, [[13.001, 52.001], [13.002, 52.001]]);
    const high = feature({ class: 'primary', layer: 2 }, [[13.001, 52.001], [13.002, 52.001]]);
    const far = feature({ class: 'primary', layer: 1 }, [[14, 53], [14.001, 53]]);
    const out = bridgeSamples([low, high, far], BOX);
    expect(out.map((s) => s.layer).sort()).toEqual([1, 2]);
  });
  it('gives a tunnel portals only where it meets the road at ground level, and drops one that does not', () => {
    const tunnel = feature({ class: 'primary', brunnel: 'tunnel', layer: -1 }, [[13.001, 52.001], [13.003, 52.001]]);
    const road = feature({ class: 'primary' }, [[13.0, 52.001], [13.001, 52.001]]);
    const ground = groundEnds([road]);
    const out = bridgeSamples([tunnel], BOX, ground);
    expect(out).toHaveLength(1);
    expect(out[0]!.tunnel).toBe(true);
    expect(out[0]!.portals).toEqual([true, false]);
    expect(bridgeSamples([tunnel], BOX)).toHaveLength(0);
    expect(groundEnds([road]).has(endKey([13.001, 52.001]))).toBe(true);
  });
  it('carries the centre line pattern of the road class', () => {
    const a = feature({ class: 'primary', layer: 1 }, [[13.001, 52.001], [13.002, 52.001]]);
    expect(bridgeSamples([a], BOX)[0]!.mid).toBe('b');
  });
  it('leaves subway tunnels out', () => {
    expect(bridgeLook({ class: 'transit' }, true)).toBeNull();
  });
});

describe('bridge ends', () => {
  it('knows which end of a bridge rests on the ground and which meets the next piece (a bridge mapped in several ways)', () => {
    const road = feature({ class: 'primary' }, [[13.0, 52.001], [13.001, 52.001]]);
    const a = feature({ class: 'primary', brunnel: 'bridge', layer: 1 }, [[13.001, 52.001], [13.002, 52.001]]);
    const b = feature({ class: 'primary', brunnel: 'bridge', layer: 1 }, [[13.002, 52.001], [13.003, 52.001]]);
    // joinPieces joins a and b into one chain: make the join a real branch by giving the pieces different layers
    const b2 = feature({ class: 'primary', brunnel: 'bridge', layer: 2 }, [[13.002, 52.001], [13.003, 52.001]]);
    const out = bridgeSamples([a, b2], BOX, groundEnds([road]));
    const lo = out.find((s) => s.layer === 1)!, hi = out.find((s) => s.layer === 2)!;
    expect(lo.grounded).toEqual([true, false]);
    expect(hi.grounded).toEqual([false, false]);
    expect(lo.joins[1]).toEqual([{ id: hi.id, end: 0 }]);
    expect(hi.joins[0]).toEqual([{ id: lo.id, end: 1 }]);
    expect(b).toBeDefined();
  });
});
