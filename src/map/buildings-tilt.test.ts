import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Map as MlMap } from 'maplibre-gl';
import { buildingsTiltState, installBuildingsTilt } from './buildings-tilt';

type Handler = () => void;

/** Minimal fake map: just enough for installBuildingsTilt; the style can be switched on later. */
function fakeMap(initial: { layers: unknown[] } | undefined) {
  let style = initial;
  const handlers: Record<string, Handler[]> = {};
  const setPaintProperty = vi.fn();
  const ml = {
    getStyle: () => style,
    getPitch: () => 0,
    style: { tileManagers: {} },
    setPaintProperty,
    on: (ev: string, h: Handler) => { (handlers[ev] ??= []).push(h); },
    off: () => {},
  } as unknown as MlMap;
  return { ml, setPaintProperty, setStyle: (s: { layers: unknown[] }) => { style = s; }, fire: (ev: string) => handlers[ev]?.forEach((h) => h()) };
}

describe('installBuildingsTilt before the style is there', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('does not throw and does not fall back while getStyle() is undefined', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const m = fakeMap(undefined);
    const dispose = installBuildingsTilt(m.ml);
    expect(() => { m.fire('styledata'); m.fire('sourcedata'); m.fire('idle'); }).not.toThrow();
    expect(buildingsTiltState().fellBack).toBe(false);
    expect(warn).not.toHaveBeenCalled();
    expect(m.setPaintProperty).not.toHaveBeenCalled();
    dispose();
  });

  it('still discovers the layers once the style arrives (no empty ids cached)', () => {
    const m = fakeMap(undefined);
    const dispose = installBuildingsTilt(m.ml);
    m.fire('styledata');
    m.setStyle({ layers: [{ id: 'b3d', type: 'fill-extrusion' }] });
    const getStyle = vi.spyOn(m.ml, 'getStyle');
    m.fire('styledata');
    // with a style present, discover() reads the layers (it would not if empty ids had been cached)
    expect(getStyle).toHaveBeenCalled();
    expect(buildingsTiltState().fellBack).toBe(false);
    dispose();
  });
});
