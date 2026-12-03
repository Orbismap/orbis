import { beforeEach, describe, expect, it } from 'vitest';
import { drawsOnlyBridges, drawsOnlyTunnels, setFlatBridgesHidden, setFlatLabelsClipped, TUNNEL_TWIN_ZOOM, tunnelCoverAt, type FlatCover } from './flat-bridges';

function fakeMap(layers: Record<string, unknown>[]) {
  const calls: string[] = [];
  const ml = {
    getStyle: () => ({ layers }),
    setFilter(id: string, filter: unknown) { calls.push(`filter ${id}`); const l = layers.find((x) => x.id === id)!; if (filter === null) delete l.filter; else l.filter = filter; },
    setLayerMuted(id: string, muted: boolean) { calls.push(`${muted ? 'mute' : 'unmute'} ${id}`); },
    setSymbolClip(ids: string[], area: unknown) { calls.push(`clip ${ids.join(',')} ${area ? 'on' : 'off'}`); },
  };
  return { ml: ml as never, calls };
}
const FOOT = [[[[13, 52], [13.1, 52], [13.1, 52.1], [13, 52]]]];
const part: FlatCover = { footprint: FOOT, complete: false };
const whole: FlatCover = { footprint: FOOT, complete: true };
const road = (id: string, filter?: unknown) => ({ id, type: 'line', source: 'ofm', 'source-layer': 'transportation', ...(filter ? { filter } : {}) });
const BRIDGE = ['==', ['get', 'brunnel'], 'bridge'];

// the module remembers what it did to a map: every test starts from a cover of nothing
beforeEach(() => { setFlatBridgesHidden(fakeMap([]).ml, null); setFlatLabelsClipped(fakeMap([]).ml, null); });

describe('drawsOnlyBridges', () => {
  it('knows the layers that draw nothing but bridges: the bridge test alone, or among the parts of an `all`', () => {
    expect(drawsOnlyBridges(BRIDGE)).toBe(true);
    expect(drawsOnlyBridges(['all', BRIDGE, ['!=', ['get', 'class'], 'path']])).toBe(true);
    expect(drawsOnlyBridges(['all', ['==', ['get', 'class'], 'primary']])).toBe(false);
    expect(drawsOnlyBridges(['any', BRIDGE, ['==', ['get', 'class'], 'primary']])).toBe(false);
    expect(drawsOnlyBridges(['!=', ['get', 'brunnel'], 'bridge'])).toBe(false);
    expect(drawsOnlyBridges(undefined)).toBe(false);
    expect(drawsOnlyBridges(null)).toBe(false);
  });
});

describe('setFlatBridgesHidden: the filter, while the cover is partial', () => {
  it('leaves the bridges out of the road layers and gives the filters back', () => {
    const own = ['==', ['get', 'class'], 'primary'];
    const layers = [road('a', own), road('b'), { id: 'water', type: 'fill', source: 'ofm', 'source-layer': 'water' }, { id: 'name', type: 'symbol', source: 'ofm', 'source-layer': 'transportation' }];
    const { ml } = fakeMap(layers);
    setFlatBridgesHidden(ml, part);
    expect(JSON.stringify(layers[0]!.filter)).toContain('bridge');
    expect(JSON.stringify(layers[0]!.filter)).toContain('primary');
    expect(JSON.stringify(layers[1]!.filter)).toContain('bridge');
    expect(layers[2]!.filter).toBeUndefined();
    expect(layers[3]!.filter).toBeUndefined();
    setFlatBridgesHidden(ml, null);
    expect(layers[0]!.filter).toEqual(own);
    expect(layers[1]!.filter).toBeUndefined();
  });
  it('only leaves out the bridges inside the footprint, and follows a footprint that changes without wrapping twice', () => {
    const own = ['==', ['get', 'class'], 'primary'];
    const layers = [road('a', own)];
    const { ml } = fakeMap(layers);
    setFlatBridgesHidden(ml, part);
    expect(JSON.stringify(layers[0]!.filter)).toContain('within');
    const other = [[[[14, 52], [14.1, 52], [14.1, 52.1], [14, 52]]]];
    setFlatBridgesHidden(ml, { footprint: other, complete: false });
    expect(JSON.stringify(layers[0]!.filter)).toContain('14.1');
    expect(JSON.stringify(layers[0]!.filter)).not.toContain('13.1');
    expect(JSON.stringify(layers[0]!.filter).match(/primary/g)).toHaveLength(1);
    setFlatBridgesHidden(ml, null);
    expect(layers[0]!.filter).toEqual(own);
  });
  it('does not wrap twice', () => {
    const layers = [road('a')];
    const { ml } = fakeMap(layers);
    setFlatBridgesHidden(ml, part);
    const once = JSON.stringify(layers[0]!.filter);
    setFlatBridgesHidden(ml, part);
    expect(JSON.stringify(layers[0]!.filter)).toBe(once);
  });
  it('mutes nothing while the cover is partial, not even a layer of bridges only', () => {
    const { ml, calls } = fakeMap([road('bridge', BRIDGE), road('roads', ['==', ['get', 'class'], 'primary'])]);
    setFlatBridgesHidden(ml, part);
    expect(calls.filter((c) => /mute/.test(c))).toEqual([]);
  });
});

describe('setFlatBridgesHidden: muting, once every bridge of the view is covered', () => {
  it('mutes the layers that draw only bridges (their filter stays as it was), and filters the ones that share their road with bridges', () => {
    const own = ['all', BRIDGE, ['!=', ['get', 'class'], 'path']];
    const layers = [road('bridge', own), road('roads', ['==', ['get', 'class'], 'primary'])];
    const { ml, calls } = fakeMap(layers);
    setFlatBridgesHidden(ml, whole);
    expect(calls).toContain('mute bridge');
    expect(calls).not.toContain('mute roads');
    expect(layers[0]!.filter).toEqual(own);
    expect(JSON.stringify(layers[1]!.filter)).toContain('within');
  });
  it('goes from the filter to the mute without a gap, and back: the filter of a layer comes back when it is muted, and is put on again when it is not', () => {
    const own = ['all', BRIDGE, ['!=', ['get', 'class'], 'path']];
    const layers = [road('bridge', own)];
    const { ml, calls } = fakeMap(layers);
    setFlatBridgesHidden(ml, part);
    expect(JSON.stringify(layers[0]!.filter)).toContain('within');
    setFlatBridgesHidden(ml, whole);
    expect(layers[0]!.filter).toEqual(own);
    expect(calls.filter((c) => c === 'mute bridge')).toHaveLength(1);
    setFlatBridgesHidden(ml, part);
    expect(calls).toContain('unmute bridge');
    expect(JSON.stringify(layers[0]!.filter)).toContain('within');
    setFlatBridgesHidden(ml, null);
    expect(layers[0]!.filter).toEqual(own);
  });
  it('unmutes everything when the cover goes', () => {
    const { ml, calls } = fakeMap([road('bridge', BRIDGE)]);
    setFlatBridgesHidden(ml, whole);
    setFlatBridgesHidden(ml, null);
    expect(calls.slice(-1)).toEqual(['unmute bridge']);
  });
  it('asserts the mute again on the next call (a style swap may have brought the layer back unmuted)', () => {
    const { ml, calls } = fakeMap([road('bridge', BRIDGE)]);
    setFlatBridgesHidden(ml, whole);
    setFlatBridgesHidden(ml, whole);
    expect(calls.filter((c) => c === 'mute bridge')).toHaveLength(2);
  });
});

describe('with no cover (Pro or the 3D option off) the map is not touched', () => {
  it('sets no filter, mutes nothing, clips nothing', () => {
    const { ml, calls } = fakeMap([road('bridge', BRIDGE), road('roads'), { id: 'label', type: 'symbol', source: 'ofm', 'source-layer': 'transportation_name' }]);
    setFlatBridgesHidden(ml, null);
    setFlatLabelsClipped(ml, null);
    expect(calls).toEqual([]);
  });
});

describe('setFlatLabelsClipped', () => {
  const label = (id: string) => ({ id, type: 'symbol', source: 'ofm', 'source-layer': 'transportation_name' });
  it('clips the road names of the basemap (not the twins, not other labels) within the covered corridors, and takes it back', () => {
    const { ml, calls } = fakeMap([label('road-label'), label('road-label.deck'), { id: 'poi', type: 'symbol', source: 'ofm', 'source-layer': 'poi' }]);
    setFlatLabelsClipped(ml, part);
    expect(calls).toEqual(['clip road-label on']);
    setFlatLabelsClipped(ml, null);
    expect(calls.slice(-1)).toEqual(['clip road-label off']);
    setFlatLabelsClipped(ml, null);
    expect(calls).toHaveLength(2);
  });
});


describe('flat tunnels', () => {
  const TUNNEL = ['==', ['get', 'brunnel'], 'tunnel'];
  it('knows the layers that draw only tunnels', () => {
    expect(drawsOnlyTunnels(TUNNEL)).toBe(true);
    expect(drawsOnlyTunnels(['all', ['==', 'brunnel', 'tunnel'], ['==', 'class', 'minor']])).toBe(true);
    expect(drawsOnlyTunnels(['==', ['get', 'brunnel'], 'bridge'])).toBe(false);
    expect(drawsOnlyTunnels(undefined)).toBe(false);
  });
  it('counts the tunnel cover only from zoom 15: 14.9 leaves the flat tunnels alone, 15 steps them aside', () => {
    expect(TUNNEL_TWIN_ZOOM).toBe(15);
    expect(tunnelCoverAt(14.9, whole)).toBeNull();
    expect(tunnelCoverAt(14.99, whole)).toBeNull();
    expect(tunnelCoverAt(15, whole)).toBe(whole);
    expect(tunnelCoverAt(17, null)).toBeNull();
  });
  it('mutes a layer that draws only tunnels once all are covered, filters it before, and gives both back', () => {
    const layers = [road('tunnel-street', TUNNEL), road('road-street', ['==', ['get', 'class'], 'minor'])];
    const { ml, calls } = fakeMap(layers);
    setFlatBridgesHidden(ml, null, tunnelCoverAt(14.9, whole));
    expect(calls).toEqual([]);
    setFlatBridgesHidden(ml, null, tunnelCoverAt(15, part));
    expect(JSON.stringify(layers[0]!.filter)).toContain('within');
    expect(JSON.stringify(layers[1]!.filter)).toContain('"tunnel"');
    expect(calls.some((c) => c.startsWith('mute'))).toBe(false);
    setFlatBridgesHidden(ml, null, tunnelCoverAt(15, whole));
    expect(calls).toContain('mute tunnel-street');
    expect(calls).not.toContain('mute road-street');
    setFlatBridgesHidden(ml, null, null);
    expect(calls).toContain('unmute tunnel-street');
    expect(layers[0]!.filter).toEqual(TUNNEL);
    expect(layers[1]!.filter).toEqual(['==', ['get', 'class'], 'minor']);
  });
  it('combines both covers in one filter without wrapping twice, and takes them back', () => {
    const own = ['==', ['get', 'class'], 'minor'];
    const layers = [road('road-street', own)];
    const { ml } = fakeMap(layers);
    setFlatBridgesHidden(ml, part, part);
    const first = JSON.stringify(layers[0]!.filter);
    setFlatBridgesHidden(ml, part, part);
    expect(JSON.stringify(layers[0]!.filter)).toBe(first);
    expect(first).toContain('bridge');
    expect(first).toContain('tunnel');
    setFlatBridgesHidden(ml, null, null);
    expect(layers[0]!.filter).toEqual(own);
  });
});
