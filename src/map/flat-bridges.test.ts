import { describe, expect, it } from 'vitest';
import { setFlatBridgesHidden } from './flat-bridges';

function fakeMap(layers: Record<string, unknown>[]) {
  return {
    getStyle: () => ({ layers }),
    setFilter(id: string, filter: unknown) { const l = layers.find((x) => x.id === id)!; if (filter === null) delete l.filter; else l.filter = filter; },
  } as never;
}
const road = (id: string, filter?: unknown) => ({ id, type: 'line', source: 'ofm', 'source-layer': 'transportation', ...(filter ? { filter } : {}) });

describe('setFlatBridgesHidden', () => {
  it('leaves the bridges out of the road layers and gives the filters back', () => {
    const own = ['==', ['get', 'class'], 'primary'];
    const layers = [road('a', own), road('b'), { id: 'water', type: 'fill', source: 'ofm', 'source-layer': 'water' }, { id: 'name', type: 'symbol', source: 'ofm', 'source-layer': 'transportation' }];
    const ml = fakeMap(layers);
    setFlatBridgesHidden(ml, true);
    expect(JSON.stringify(layers[0]!.filter)).toContain('bridge');
    expect(JSON.stringify(layers[0]!.filter)).toContain('primary');
    expect(JSON.stringify(layers[1]!.filter)).toContain('bridge');
    expect(layers[2]!.filter).toBeUndefined();
    expect(layers[3]!.filter).toBeUndefined();
    setFlatBridgesHidden(ml, false);
    expect(layers[0]!.filter).toEqual(own);
    expect(layers[1]!.filter).toBeUndefined();
  });
  it('does not wrap twice', () => {
    const layers = [road('a')];
    const ml = fakeMap(layers);
    setFlatBridgesHidden(ml, true);
    const once = JSON.stringify(layers[0]!.filter);
    setFlatBridgesHidden(ml, true);
    expect(JSON.stringify(layers[0]!.filter)).toBe(once);
  });
});
