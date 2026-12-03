import { describe, expect, it } from 'vitest';
import { endKey } from './chains';
import { bridgeLook, bridgeSamples, groundEnds, groundLines, areaOf, groupTiles, scanGroups, type LoadedTile } from './source';
import { footprintsOfTunnels } from './footprint';

const feature = (props: Record<string, unknown>, coordinates: number[][]) => ({ properties: props, geometry: { type: 'LineString', coordinates } });
const BOX: [number, number, number, number] = [13, 52, 13.01, 52.01];

describe('bridgeLook', () => {
  it('knows roads, paths and railways, and nothing else', () => {
    expect(bridgeLook({ class: 'primary' })?.kind).toBe('road');
    expect(bridgeLook({ class: 'path', subclass: 'footway' })?.kind).toBe('path');
    expect(bridgeLook({ class: 'rail' })?.kind).toBe('rail');
    expect(bridgeLook({ class: 'path', subclass: 'cycleway' })).toMatchObject({ kind: 'path', cycle: true });
    expect(bridgeLook({ class: 'path', subclass: 'footway' })?.cycle).toBe(false);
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

describe('what lies under a bridge', () => {
  it('publishes the road the bridge crosses and the road that goes on from its ends', () => {
    const bridge = feature({ class: 'primary', brunnel: 'bridge', layer: 1 }, [[13.001, 52.005], [13.003, 52.005]]);
    const before = feature({ class: 'primary' }, [[13.0, 52.005], [13.001, 52.005]]);
    const after = feature({ class: 'primary' }, [[13.003, 52.005], [13.004, 52.005]]);
    const under = feature({ class: 'secondary' }, [[13.002, 52.004], [13.002, 52.006]]);
    const ground = [before, after, under];
    const [b] = bridgeSamples([bridge], BOX, groundEnds(ground), { lines: groundLines(ground) });
    expect(b!.grounded).toEqual([true, true]);
    expect(b!.needs.filter((n) => n.on === 'line')).toHaveLength(1);
    expect(b!.approach[0]![1]).toEqual([13.0, 52.005]);
    expect(b!.approach[1]![1]).toEqual([13.004, 52.005]);
  });
  it('keeps the whole of a long bridge when only a piece of it is in view', () => {
    const near = feature({ class: 'primary', brunnel: 'bridge', layer: 1 }, [[13.005, 52.005], [13.02, 52.005]]);
    const far = feature({ class: 'primary', brunnel: 'bridge', layer: 2 }, [[13.02, 52.005], [13.05, 52.005]]);
    expect(bridgeSamples([near, far], BOX)).toHaveLength(2);
  });
});

describe('bridge ids', () => {
  it('are one per bridge: ways that fork from one node and have as many points are two bridges', () => {
    const a = feature({ class: 'primary', brunnel: 'bridge', layer: 1 }, [[13.001, 52.001], [13.002, 52.0015], [13.003, 52.002]]);
    const b = feature({ class: 'primary', brunnel: 'bridge', layer: 1 }, [[13.001, 52.001], [13.002, 52.0005], [13.003, 52.0]]);
    const c = feature({ class: 'primary', brunnel: 'bridge', layer: 1 }, [[13.001, 52.001], [13.0005, 52.001]]);
    // three ways meet at the first node: three bridges, a and b with the same start and as many points
    const ids = bridgeSamples([a, b, c], BOX).map((s) => s.id);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
  });
});

describe('bridge areas', () => {
  it('finds the area a bridge lies in by the middle of its line', () => {
    const ring: [number, number][] = [[13.398, 52.517], [13.4, 52.517], [13.4, 52.518], [13.398, 52.518], [13.398, 52.517]];
    expect(areaOf([[13.3985, 52.5175], [13.3995, 52.5175]], [ring])).not.toBeNull();
    expect(areaOf([[13.5, 52.5175], [13.501, 52.5175]], [ring])).toBeNull();
  });
});

describe('the tunnels of a scan', () => {
  const road = feature({ class: 'primary' }, [[13.0, 52.001], [13.001, 52.001]]);
  // the zoom-14 tiles around the box, so that every group is whole; the features are in the first
  const x0 = Math.floor(((13.005 + 180) / 360) * 2 ** 14), y0 = Math.floor(((1 - Math.asinh(Math.tan((52.005 * Math.PI) / 180)) / Math.PI) / 2) * 2 ** 14);
  const tile = (...bridges: ReturnType<typeof feature>[]) => {
    const tiles: LoadedTile[] = [];
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) tiles.push({ x: x0 + dx, y: y0 + dy, data: { bridges: dx || dy ? [] : bridges, ground: dx || dy ? [] : [road], water: [], waterway: [] } } as unknown as LoadedTile);
    return tiles;
  };
  const tunnel = feature({ class: 'primary', brunnel: 'tunnel', layer: -1 }, [[13.001, 52.001], [13.003, 52.001]]);

  it('has the corridor of every published tunnel by id, and all of them are there when nothing was left out', () => {
    const scan = scanGroups(groupTiles(tile(tunnel)), BOX);
    const id = scan.shown[0]!.id;
    expect(Object.keys(scan.tunnels)).toEqual([id]);
    expect(scan.tunnels[id]![0]![0]!.length).toBeGreaterThan(4);
    expect(scan.tunnelsWhole).toBe(true);
    expect(footprintsOfTunnels(scan.shown)).toEqual(scan.tunnels);
  });
  it('is not whole while a tunnel of the box is not modelled (a footway tunnel, one with no portal, one too short): its flat copy stays', () => {
    const foot = feature({ class: 'path', subclass: 'footway', brunnel: 'tunnel', layer: -1 }, [[13.004, 52.001], [13.005, 52.001]]);
    expect(scanGroups(groupTiles(tile(tunnel, foot)), BOX).tunnelsWhole).toBe(false);
    const lone = feature({ class: 'primary', brunnel: 'tunnel', layer: -1 }, [[13.006, 52.005], [13.007, 52.005]]);
    expect(scanGroups(groupTiles(tile(tunnel, lone)), BOX).tunnelsWhole).toBe(false);
    const short = feature({ class: 'primary', brunnel: 'tunnel', layer: -1 }, [[13.0, 52.001], [13.0001, 52.001]]);
    expect(scanGroups(groupTiles(tile(short)), BOX).tunnelsWhole).toBe(false);
    // one far outside the box does not count
    const away = feature({ class: 'path', subclass: 'footway', brunnel: 'tunnel', layer: -1 }, [[14.0, 53.0], [14.001, 53.0]]);
    expect(scanGroups(groupTiles(tile(tunnel, away)), BOX).tunnelsWhole).toBe(true);
  });
});
