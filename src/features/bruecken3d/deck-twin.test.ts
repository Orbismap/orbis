import type { LayerSpecification } from 'maplibre-gl';
import { describe, expect, it } from 'vitest';
import { decodeProfile, toGrid } from '../../ext/profile-codec';
import type { DeckLine, DeckLines } from '../../ext/types';
import { afterDrawn, DRAWN_TIMEOUT_MS, type DrawnHooks } from './deck-draw';
import { coverOf, coverOfTunnels, deckFeatures, deckRuns, deckTwin, densifyLine, ELEVATION_PROP, labelFeatures, labelProfile, labelTwin } from './deck-twin';

const line = (o: Partial<DeckLine> = {}): DeckLine => ({ id: 'p1', group: 'g1', line: [[13.4, 52.5], [13.4003, 52.5], [13.4006, 52.5]], z: [30, 32, 34], kind: 'road', width: 7, mid: 'a', level: 1, ...o });
const lines = (...l: DeckLine[]): DeckLines => ({ lines: l, groups: [...new Set(l.map((x) => x.group))], tunnels: [] });

describe('deckFeatures', () => {
  it('has a road feature per line with the properties of the flat roads, and the profile that is the line with its heights', () => {
    const { roads } = deckFeatures(lines(line()));
    expect(roads.features).toHaveLength(1);
    const f = roads.features[0]!;
    expect(f.properties).toMatchObject({ lv: 1, br: 1, w: 7, pth: 0, cls: 'primary', mid: '' });
    const run = decodeProfile(f.properties[ELEVATION_PROP] as string)[0]!;
    run.points.forEach((p, i) => { expect(toGrid(p.lng)).toBe(toGrid(f.geometry.coordinates[i]![0])); expect(p.z).toBeCloseTo([30, 32, 34][i]!, 1); });
  });
  it('a footway is a path of the footway colour class, a centre line only where the road has one', () => {
    const { roads, marks } = deckFeatures(lines(line({ kind: 'path', width: 2, mid: '' }), line({ id: 'p2', mid: 'b' })));
    expect(roads.features[0]!.properties).toMatchObject({ pth: 1, cls: 'foot', w: 2 });
    expect(marks.features).toHaveLength(1);
    expect(marks.features[0]!.properties).toMatchObject({ mid: 'b', lv: 1 });
    expect(marks.features[0]!.properties[ELEVATION_PROP]).toBe(roads.features[1]!.properties[ELEVATION_PROP]);
  });
  it('a cycle way is a path of the cycle colour class, so the deck draws it as the flat layer does', () => {
    const { roads } = deckFeatures(lines(line({ kind: 'path', width: 2, mid: '', cycle: true })));
    expect(roads.features[0]!.properties).toMatchObject({ pth: 1, cls: 'cycle' });
  });
  it('is empty without lines', () => {
    expect(deckFeatures(null).roads.features).toEqual([]);
  });
  it('has a tunnel as level -1 off the bridges, and a flight of steps as steps on the ground, each with its profile', () => {
    const { roads, marks } = deckFeatures(lines(line({ id: 't', level: -1, mid: '', z: [100, 98, 96] }), line({ id: 's', kind: 'steps', level: 0, width: 2.5, mid: '', z: [10, 11, 12] })));
    expect(roads.features[0]!.properties).toMatchObject({ lv: -1, br: 0, pth: 0, cls: 'primary' });
    expect(roads.features[1]!.properties).toMatchObject({ lv: 0, br: 0, pth: 1, cls: 'steps', w: 2.5 });
    expect(marks.features).toHaveLength(0);
    expect(decodeProfile(roads.features[0]!.properties[ELEVATION_PROP] as string)[0]!.points.map((p) => p.z)).toEqual([100, 98, 96]);
  });
  it('lets only decks carry the heights of a bridge label', () => {
    expect(deckRuns(lines(line({ id: 'b' }), line({ id: 't', level: -1 }), line({ id: 's', kind: 'steps', level: 0 })))).toHaveLength(1);
  });
});

describe('deckTwin: the same layer on the deck lines', () => {
  const spec = {
    id: 'strassenmarkierungen.net.b.surf', type: 'line', source: 'strassenmarkierungen.roads', minzoom: 15, filter: ['==', ['get', 'lv'], 1],
    layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['get', 'rank'] }, paint: { 'line-color': '#262a35', 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 16, 5, 22, 320], 'line-opacity': 0.8 },
  } as unknown as LayerSpecification;
  const sources = { 'strassenmarkierungen.roads': 'strassenmarkierungen.deck-roads' };

  it('has the paint, the filter, the zoom range and the layout of the layer it replaces, plus the profile and flat ends (round joins stay); only the id and the source differ', () => {
    const twin = deckTwin(spec, sources)! as unknown as Record<string, unknown>;
    const { id, source, layout, ...rest } = twin;
    const { id: _i, source: _s, layout: ownLayout, ...ownRest } = spec as unknown as Record<string, unknown>;
    expect(rest).toEqual(ownRest);
    expect(id).toBe('strassenmarkierungen.net.b.surf.deck');
    expect(source).toBe('strassenmarkierungen.deck-roads');
    expect(layout).toEqual({ ...(ownLayout as object), 'line-cap': 'butt', 'line-elevation-profile': ['get', ELEVATION_PROP] });
  });
  it('adds only the paint it is given (the tunnel twins: never hidden by the terrain over them)', () => {
    const twin = deckTwin(spec, sources, { 'line-depth-occlusion-factor': 1 })! as unknown as { paint: Record<string, unknown> };
    expect(twin.paint).toEqual({ ...(spec as unknown as { paint: object }).paint, 'line-depth-occlusion-factor': 1 });
  });
  it('does not change the layer it is made from', () => {
    const before = JSON.stringify(spec);
    deckTwin(spec, sources);
    expect(JSON.stringify(spec)).toBe(before);
  });
  it('is none for a fill, a symbol, or a layer of a source without a twin', () => {
    expect(deckTwin({ ...spec, type: 'fill' } as never, sources)).toBeNull();
    expect(deckTwin({ ...spec, type: 'symbol' } as never, sources)).toBeNull();
    expect(deckTwin({ ...spec, source: 'other' } as never, sources)).toBeNull();
  });
});

describe('labelTwin', () => {
  const label = { id: 'karte.road', type: 'symbol', source: 'ofm', 'source-layer': 'transportation_name', minzoom: 12.5, filter: ['in', ['get', 'class'], ['literal', ['primary']]], layout: { 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-size': 11 }, paint: { 'text-color': '#000' } } as unknown as LayerSpecification;
  it('is the same label layer on the label source, without the tile layer, with the profile', () => {
    const t = labelTwin(label, 'x.deck-labels')! as unknown as Record<string, unknown>;
    expect(t.id).toBe('karte.road.deck');
    expect(t.source).toBe('x.deck-labels');
    expect('source-layer' in t).toBe(false);
    expect(t.paint).toEqual({ 'text-color': '#000' });
    expect(t.filter).toEqual((label as unknown as Record<string, unknown>).filter);
    expect(t.layout).toEqual({ 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-size': 11, 'symbol-elevation-profile': ['get', ELEVATION_PROP] });
  });
  it('is none for a label that is not along a line, a hidden one, or another tile layer', () => {
    expect(labelTwin({ ...label, layout: { 'symbol-placement': 'point' } } as never, 'x')).toBeNull();
    expect(labelTwin({ ...label, layout: { 'symbol-placement': 'line', visibility: 'none' } } as never, 'x')).toBeNull();
    expect(labelTwin({ ...label, 'source-layer': 'place' } as never, 'x')).toBeNull();
  });
});

describe('labelFeatures', () => {
  const d = lines(line({ line: [[13.4, 52.5], [13.401, 52.5]], z: [30, 40] }));
  it('gives the label of a bridge the profile of the deck it lies on, with its own properties; a label on no deck is left out; the same label twice is once', () => {
    const on = { geometry: { type: 'LineString', coordinates: [[13.4002, 52.50001], [13.4008, 52.50001]] }, properties: { name: 'Brückenstraße', class: 'primary' } };
    const off = { geometry: { type: 'LineString', coordinates: [[13.4002, 52.51], [13.4008, 52.51]] }, properties: { name: 'Anderswo' } };
    const fc = labelFeatures([on, off, on], d);
    expect(fc.features).toHaveLength(1);
    const f = fc.features[0] as { properties: Record<string, unknown> };
    expect(f.properties.name).toBe('Brückenstraße');
    const pts = decodeProfile(f.properties[ELEVATION_PROP] as string)[0]!.points;
    expect(pts.length).toBeGreaterThan(2);
    // 30 m at the deck's start, 40 m at its end: the label's ends are at 32 and 38
    expect(pts[0]!.z).toBeCloseTo(32, 0);
    expect(pts[pts.length - 1]!.z).toBeCloseTo(38, 0);
  });
  it('is empty without deck lines', () => {
    expect(labelFeatures([{ geometry: { type: 'LineString', coordinates: [[1, 1], [2, 2]] }, properties: {} }], null).features).toEqual([]);
  });
  it('densifies the line so the profile follows the deck between its vertices', () => {
    const dense = densifyLine([[13.4, 52.5], [13.401, 52.5]], 10);
    expect(dense.length).toBeGreaterThan(5);
    expect(labelProfile([[1, 1], [2, 2]], () => undefined)).toBeNull();
  });
});

describe('coverOf', () => {
  const poly = (x: number) => [[[[x, 52], [x + 0.1, 52], [x + 0.1, 52.1], [x, 52]]]];
  const fp = (whole: boolean, ...groups: string[]) => ({ byGroup: new Map(groups.map((g, i) => [g, poly(13 + i)] as const)), whole });
  it('is the corridors of the groups whose lines are there, and complete when that is every group of the view', () => {
    expect(coverOf(lines(line({ group: 'a' }), line({ id: 'x', group: 'b' })), fp(true, 'a', 'b'))).toMatchObject({ complete: true });
    expect(coverOf(lines(line({ group: 'a' })), fp(true, 'a', 'b'))).toMatchObject({ complete: false });
    expect(coverOf(lines(line({ group: 'a' })), fp(true, 'a', 'b'))!.footprint).toHaveLength(1);
  });
  it('is not complete while a group of the view is missing (its tiles are not all there)', () => {
    expect(coverOf(lines(line({ group: 'a' })), fp(false, 'a'))!.complete).toBe(false);
  });
  it('is nothing without lines, without corridors, or for groups that have none', () => {
    expect(coverOf(null, fp(true, 'a'))).toBeNull();
    expect(coverOf(lines(line()), null)).toBeNull();
    expect(coverOf(lines(line({ group: 'z' })), fp(true, 'a'))).toBeNull();
  });
});

describe('afterDrawn: the flat bridges step aside after the lines are on screen', () => {
  function rig(loaded: boolean) {
    const handlers = new Set<() => void>();
    const state = { loaded, repaints: 0, frames: [] as (() => void)[], timers: [] as { fn: () => void; ms: number; cleared: boolean }[] };
    const ml = { isSourceLoaded: () => state.loaded, on: (_: string, f: () => void) => handlers.add(f), off: (_: string, f: () => void) => handlers.delete(f), triggerRepaint: () => { state.repaints++; } } as never;
    const hooks: DrawnHooks = { raf: (fn) => state.frames.push(fn), later: (fn, ms) => { const t = { fn, ms, cleared: false }; state.timers.push(t); return t as never; }, clear: (t) => { (t as never as { cleared: boolean }).cleared = true; } };
    const frame = () => { const f = state.frames.shift(); f?.(); };
    return { ml, hooks, state, handlers, frame, data: () => { state.loaded = true; for (const h of [...handlers]) h(); } };
  }
  it('waits for the sources, then two frames, then calls back once', () => {
    const r = rig(false);
    let n = 0;
    afterDrawn(r.ml, ['a', 'b'], () => n++, r.hooks);
    expect(n).toBe(0);
    r.data();
    expect(r.state.repaints).toBe(1);
    expect(n).toBe(0);
    r.frame();
    expect(n).toBe(0);
    r.frame();
    expect(n).toBe(1);
    r.data();
    r.frame(); r.frame();
    expect(n).toBe(1);
    expect(r.handlers.size).toBe(0);
  });
  it('goes on at once when the sources have their data, and gives up waiting after a timeout', () => {
    const a = rig(true);
    let n = 0;
    afterDrawn(a.ml, ['a'], () => n++, a.hooks);
    a.frame(); a.frame();
    expect(n).toBe(1);
    const b = rig(false);
    let m = 0;
    afterDrawn(b.ml, ['a'], () => m++, b.hooks);
    expect(b.state.timers[0]!.ms).toBe(DRAWN_TIMEOUT_MS);
    b.state.timers[0]!.fn();
    b.frame(); b.frame();
    expect(m).toBe(1);
  });
  it('a newer set of lines cancels the wait: nothing is called back', () => {
    const r = rig(false);
    let n = 0;
    const cancel = afterDrawn(r.ml, ['a'], () => n++, r.hooks);
    cancel();
    r.data();
    r.frame(); r.frame();
    expect(n).toBe(0);
    expect(r.handlers.size).toBe(0);
    expect(r.state.timers[0]!.cleared).toBe(true);
    // cancelled between the frames
    const q = rig(true);
    let k = 0;
    const c2 = afterDrawn(q.ml, ['a'], () => k++, q.hooks);
    q.frame();
    c2();
    q.frame();
    expect(k).toBe(0);
  });
});


describe('coverOfTunnels', () => {
  const fp = [[[[13, 52], [13.1, 52], [13.1, 52.1], [13, 52]]]];
  const tl = (...ids: string[]): DeckLines => ({ lines: [], groups: [], tunnels: ids });
  it('covers the tunnels that have a line, and is complete when all of the view do and none was left out', () => {
    const f = { byId: new Map([['a', fp], ['b', fp]]), whole: true };
    expect(coverOfTunnels(tl('a', 'b'), f)).toMatchObject({ complete: true });
    expect(coverOfTunnels(tl('a'), f)).toMatchObject({ complete: false });
    expect(coverOfTunnels(tl('a', 'b'), { ...f, whole: false })).toMatchObject({ complete: false });
    expect(coverOfTunnels(tl('x'), f)).toBeNull();
    expect(coverOfTunnels(null, f)).toBeNull();
    expect(coverOfTunnels(tl('a'), null)).toBeNull();
  });
});
