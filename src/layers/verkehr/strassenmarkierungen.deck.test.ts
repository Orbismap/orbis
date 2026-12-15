// The layer with Orbis Pro: the stage draws the bridges, the map the tunnels on their lines; nothing at all of it while Pro is off.
import { signal } from '@preact/signals';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bridgeGroupFootprints, bridgesCovered, deckLines, roadsChannel, tunnelFootprints, tunnelsCovered } from '../../ext/channels';
import type { DeckLines } from '../../ext/types';

const pro = vi.hoisted(() => ({ on: null as unknown as { value: boolean } }));
vi.mock('../../ext/loader', () => ({ proAvailable: true }));
vi.mock('../../ext/licence', async () => { const { signal: s } = await import('@preact/signals'); pro.on = s(true); return { proEnabled: pro.on }; });
vi.mock('../../render/roadicons', () => ({ addArrowIcons: () => {}, arrowId: (k: string) => `arrow-${k}` }));
vi.mock('../../features/bruecken3d/start', () => ({ startBridgeSource: () => () => {} }));
vi.mock('../../state/view', () => ({ claimTerrain: () => () => {} }));
vi.mock('../../karten/active', () => ({ activeIds: { value: [] as string[] } }));
vi.mock('../../data/worker/pool', () => ({ runParser: () => new Promise(() => {}) }));

import layer from './strassenmarkierungen';

type Spec = { id: string; type: string; source: string; filter?: unknown; paint?: Record<string, unknown>; layout?: Record<string, unknown>; minzoom?: number };
function rig() {
  const layers: Spec[] = [{ id: 'slot:points', type: 'background', source: '' }, { id: 'label-above', type: 'symbol', source: 'x' }, { id: 'slot:labels', type: 'background', source: '' }];
  const sources = new Map<string, unknown>();
  const log: string[] = [];
  const ml = {
    getCenter: () => ({ lat: 52.5, lng: 13.4 }), getZoom: () => 16, on() {}, off() {}, isMoving: () => false, triggerRepaint() {},
    getLayer: (id: string) => layers.find((l) => l.id === id),
    getSource: (id: string) => (sources.has(id) ? { setData: (d: unknown) => { sources.set(id, d); log.push(`data ${id}`); } } : undefined),
    isSourceLoaded: () => true,
    setFilter(id: string, f: unknown) { const l = layers.find((x) => x.id === id); if (l) l.filter = f; },
    setLayoutProperty() {}, setPaintProperty() {}, setLayerMuted(id: string, m: boolean) { log.push(`${m ? 'mute' : 'unmute'} ${id}`); },
    moveLayer(id: string, before: string) { const i = layers.findIndex((l) => l.id === id); const [l] = layers.splice(i, 1); layers.splice(layers.findIndex((x) => x.id === before), 0, l!); log.push(`move ${id}`); },
    getStyle: () => ({ layers }), querySourceFeatures: () => [],
  };
  const map = {
    ml,
    addSource: (id: string, s: unknown) => { sources.set(id, (s as { data: unknown }).data); log.push(`source ${id}`); },
    addLayer: (spec: Spec, _slot: string) => { layers.splice(layers.findIndex((l) => l.id === 'slot:labels'), 0, spec); },
    remove: (ids: { layers?: string[]; sources?: string[] }) => { for (const id of ids.layers ?? []) { const i = layers.findIndex((l) => l.id === id); if (i >= 0) layers.splice(i, 1); } for (const id of ids.sources ?? []) sources.delete(id); log.push(`remove ${(ids.layers ?? []).length}/${(ids.sources ?? []).length}`); },
  };
  const ctx = { id: 'strassenmarkierungen', map, options: signal({}), opacity: signal(1), signal: new AbortController().signal, status() {} };
  const handle = (layer as unknown as { mount(c: unknown): { destroy(): void } }).mount(ctx);
  return { layers, sources, log, handle, ctx };
}
const DECK: DeckLines = { lines: [{ id: 'p', group: 'g', line: [[13.4, 52.5], [13.4003, 52.5]], z: [30, 31], kind: 'road', width: 7, mid: 'a', level: 1 }], groups: ['g'], tunnels: [] };

beforeEach(() => { vi.stubGlobal('requestAnimationFrame', (fn: () => void) => setTimeout(fn, 16)); pro.on.value = true; deckLines.value = null; bridgesCovered.value = null; bridgeGroupFootprints.value = null; tunnelsCovered.value = null; tunnelFootprints.value = null; });

afterEach(() => { vi.unstubAllGlobals(); });

describe('the layer with 3D bridges off (no Orbis Pro)', () => {
  it('adds no twin layer, no source for the deck lines, and covers nothing, even when deck lines are offered', () => {
    pro.on.value = false;
    const r = rig();
    deckLines.value = DECK;
    expect(r.layers.some((l) => l.id.endsWith('.deck'))).toBe(false);
    expect([...r.sources.keys()].some((s) => s.includes('deck'))).toBe(false);
    expect(bridgesCovered.value).toBeNull();
    expect(tunnelsCovered.value).toBeNull();
    expect(r.log.some((l) => l.startsWith('mute') || l.startsWith('unmute'))).toBe(false);
    r.handle.destroy();
  });
  it('adds none while Pro is off, nor before the first lines come', () => {
    pro.on.value = false;
    const off = rig();
    deckLines.value = DECK;
    expect(off.layers.some((l) => l.id.endsWith('.deck'))).toBe(false);
    off.handle.destroy();
    pro.on.value = true;
    deckLines.value = null;
    const early = rig();
    expect(early.layers.some((l) => l.id.endsWith('.deck'))).toBe(false);
    early.handle.destroy();
  });
});

describe('the bridges with Orbis Pro on', () => {
  const FOOT = { byGroup: new Map([['g', [[[[13, 52], [13.1, 52], [13.1, 52.1], [13, 52]]]]]]), whole: true };
  afterEach(() => { roadsChannel.reset(); vi.useRealTimers(); });

  it('have no twin: the stage draws their streets, the map only tunnels', () => {
    const r = rig();
    deckLines.value = DECK;
    expect(r.layers.filter((l) => l.id.endsWith('.deck')).map((l) => l.id)).toEqual(['strassenmarkierungen.net.t.case.deck', 'strassenmarkierungen.net.t.surf.deck']);
    expect((r.sources.get('strassenmarkierungen.deck-roads') as { features: unknown[] }).features).toEqual([]);
    r.handle.destroy();
  });
  it('stay flat while the stage has the decks but not yet the streets, on the basemap too, and step aside once it has both', () => {
    const r = rig();
    const filter = (id: string) => JSON.stringify(r.layers.find((l) => l.id === `strassenmarkierungen.${id}`)!.filter);
    const own = filter('net.b.surf');
    bridgeGroupFootprints.value = FOOT;
    vi.useFakeTimers();
    deckLines.value = DECK;
    vi.advanceTimersByTime(40);
    expect(bridgesCovered.value).toBeNull();
    expect(filter('net.b.surf')).toBe(own);
    const release = roadsChannel.present();
    expect(bridgesCovered.value).toMatchObject({ complete: true });
    for (const id of ['net.b.surf', 'net.c.surf', 'net.b.mid-a', 'oneway.raised']) expect(filter(id), id).toContain('["!=",["get","br"],1]');
    // the kerb polygons of the bridges go whole
    expect(filter('net.b.case')).toContain('-9');
    release();
    expect(bridgesCovered.value).toBeNull();
    expect(filter('net.b.surf')).toBe(own);
    r.handle.destroy();
  });
  it('step aside on the basemap only once the lines are drawn, and come back with the lines gone', () => {
    const r = rig();
    const release = roadsChannel.present();
    bridgeGroupFootprints.value = FOOT;
    vi.useFakeTimers();
    deckLines.value = DECK;
    expect(bridgesCovered.value).toBeNull();
    vi.advanceTimersByTime(40);
    expect(bridgesCovered.value).toMatchObject({ complete: true });
    deckLines.value = null;
    expect(bridgesCovered.value).toBeNull();
    expect(r.layers.some((l) => l.id.endsWith('.deck'))).toBe(false);
    release();
    r.handle.destroy();
  });
});

describe('tunnels with the lines there', () => {
  const FP = [[[[13.39, 52.49], [13.41, 52.49], [13.41, 52.51], [13.39, 52.49]]]];
  const TUNNEL_LINES: DeckLines = { lines: [{ id: 't1', group: 'g', line: [[13.4, 52.5], [13.4003, 52.5]], z: [30, 28], kind: 'road', width: 7, mid: '', level: -1 }], groups: [], tunnels: ['t1'] };

  it('has a twin of the flat tunnel layers (under the terrain, never hidden by it), nothing for the steps or the flat ground roads', () => {
    const r = rig();
    deckLines.value = TUNNEL_LINES;
    const twin = (id: string) => r.layers.find((l) => l.id === `strassenmarkierungen.${id}.deck`)!;
    for (const id of ['net.t.case', 'net.t.surf']) {
      expect(twin(id), id).toBeDefined();
      expect(twin(id).source).toBe('strassenmarkierungen.deck-roads');
      expect(twin(id).paint!['line-depth-occlusion-factor']).toBe(1);
      expect(twin(id).layout!['line-elevation-profile']).toEqual(['get', 'elevation']);
      expect(twin(id).layout!['line-cap']).toBe('butt');
      expect(twin(id).filter).toEqual(r.layers.find((l) => l.id === `strassenmarkierungen.${id}`)!.filter);
    }
    expect(twin('net.steps')).toBeUndefined();
    expect(twin('net.g.surf')).toBeUndefined();
    expect(twin('net.paths')).toBeUndefined();
    const roads = r.sources.get('strassenmarkierungen.deck-roads') as { features: { properties: Record<string, unknown> }[] };
    expect(roads.features.map((f) => f.properties.lv)).toEqual([-1]);
    r.handle.destroy();
  });
  it('steps the flat tunnels aside only once the lines are drawn: filtered for part of the tunnels, muted for all of them; and gives them back', () => {
    const r = rig();
    tunnelFootprints.value = { byId: new Map([['t1', FP], ['t2', FP]]), whole: true };
    vi.useFakeTimers();
    deckLines.value = TUNNEL_LINES;
    expect(tunnelsCovered.value).toBeNull();
    expect(r.log.some((l) => l.startsWith('mute'))).toBe(false);
    vi.advanceTimersByTime(40);
    // t2 has no line: part of the tunnels, the flat layers are filtered
    expect(tunnelsCovered.value).toMatchObject({ complete: false });
    expect(JSON.stringify(r.layers.find((l) => l.id === 'strassenmarkierungen.net.t.surf')!.filter)).toContain('within');
    expect(r.log.some((l) => l.startsWith('mute'))).toBe(false);
    // all of them: muted
    tunnelFootprints.value = { byId: new Map([['t1', FP]]), whole: true };
    expect(tunnelsCovered.value).toMatchObject({ complete: true });
    expect(r.log).toContain('mute strassenmarkierungen.net.t.surf');
    expect(r.log).toContain('mute strassenmarkierungen.net.t.case');
    expect(r.log.some((l) => l.includes('net.g.'))).toBe(false);
    deckLines.value = null;
    expect(tunnelsCovered.value).toBeNull();
    expect(r.log).toContain('unmute strassenmarkierungen.net.t.surf');
    expect(JSON.stringify(r.layers.find((l) => l.id === 'strassenmarkierungen.net.t.surf')!.filter)).not.toContain('within');
    vi.useRealTimers();
    r.handle.destroy();
  });
});

describe('the measured carriageways', () => {
  it('lie over the estimated streets of the ground, under the paint and the bridges', () => {
    const r = rig();
    const at = (id: string) => r.layers.findIndex((l) => l.id === `strassenmarkierungen.${id}`);
    const order = ['net.paths', 'net.g.surf', 'net.areas.case', 'net.areas.surf', 'net.g.mid-t', 'oneway', 'net.b.surf', 'oneway.raised'].map(at);
    expect(order.every((x) => x >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    r.handle.destroy();
  });
});
