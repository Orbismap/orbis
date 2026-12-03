import { describe, expect, it } from 'vitest';
import { setFlatBridgesHidden } from './flat-bridges';

function fakeMap(layers: Record<string, unknown>[]) {
  return {
    getStyle: () => ({ layers }),
    setFilter(id: string, filter: unknown) { const l = layers.find((x) => x.id === id)!; if (filter === null) delete l.filter; else l.filter = filter; },
  } as never;
}
const FOOT = [[[[13, 52], [13.1, 52], [13.1, 52.1], [13, 52]]]];
const road = (id: string, filter?: unknown) => ({ id, type: 'line', source: 'ofm', 'source-layer': 'transportation', ...(filter ? { filter } : {}) });

describe('setFlatBridgesHidden', () => {
  it('leaves the bridges out of the road layers and gives the filters back', () => {
    const own = ['==', ['get', 'class'], 'primary'];
    const layers = [road('a', own), road('b'), { id: 'water', type: 'fill', source: 'ofm', 'source-layer': 'water' }, { id: 'name', type: 'symbol', source: 'ofm', 'source-layer': 'transportation' }];
    const ml = fakeMap(layers);
    setFlatBridgesHidden(ml, FOOT);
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
    const ml = fakeMap(layers);
    setFlatBridgesHidden(ml, FOOT);
    expect(JSON.stringify(layers[0]!.filter)).toContain('within');
    const other = [[[[14, 52], [14.1, 52], [14.1, 52.1], [14, 52]]]];
    setFlatBridgesHidden(ml, other);
    expect(JSON.stringify(layers[0]!.filter)).toContain('14.1');
    expect(JSON.stringify(layers[0]!.filter)).not.toContain('13.1');
    expect(JSON.stringify(layers[0]!.filter).match(/primary/g)).toHaveLength(1);
    setFlatBridgesHidden(ml, null);
    expect(layers[0]!.filter).toEqual(own);
  });
  it('does not wrap twice', () => {
    const layers = [road('a')];
    const ml = fakeMap(layers);
    setFlatBridgesHidden(ml, FOOT);
    const once = JSON.stringify(layers[0]!.filter);
    setFlatBridgesHidden(ml, FOOT);
    expect(JSON.stringify(layers[0]!.filter)).toBe(once);
  });
});
