// The layer with Orbis Pro's deck lines: twins derived from the flat bridge layers, nothing at all while the 3D option is off.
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

describe('the layer with Orbis Pro on (3D always) and deck lines there', () => {
  it('has a twin of every flat bridge line layer, the same paint, filter and zoom range, with the profile, above the stage; and a kerb under the surface', () => {
    const r = rig();
    deckLines.value = DECK;
    const flat = (id: string) => r.layers.find((l) => l.id === `strassenmarkierungen.${id}`)!;
    const twin = (id: string) => r.layers.find((l) => l.id === `strassenmarkierungen.${id}.deck`)!;
    for (const id of ['net.b.surf', 'net.c.surf', 'net.b.mid-a', 'net.c.mid-d']) {
      expect(twin(id), id).toBeDefined();
      expect(twin(id).paint).toEqual(flat(id).paint);
      expect(twin(id).filter).toEqual(flat(id).filter);
      expect(twin(id).minzoom).toBe(flat(id).minzoom);
      expect(twin(id).layout).toEqual({ ...flat(id).layout, 'line-cap': 'butt', 'line-elevation-profile': ['get', 'elevation'] });
    }
    expect(twin('net.b.surf').source).toBe('strassenmarkierungen.deck-roads');
    expect(twin('net.b.mid-a').source).toBe('strassenmarkierungen.deck-marks');
    // no twin of what is not a line (the arrows, the zebras) or of the ground roads; the flat kerb polygon stays a fill
    expect(twin('oneway')).toBeUndefined();
    expect(twin('zebra.derived')).toBeUndefined();
    expect(flat('net.b.case').type).toBe('fill');
    expect(twin('net.g.surf')).toBeUndefined();
    // the kerb of the bridge, as a line, drawn before its surface
    const order = r.layers.map((l) => l.id);
    expect(order.indexOf('strassenmarkierungen.net.b.case.deck')).toBeGreaterThan(-1);
    expect(order.indexOf('strassenmarkierungen.net.b.case.deck')).toBeLessThan(order.indexOf('strassenmarkierungen.net.b.surf.deck'));
    // above the stage (the first layer above the marker of the points slot), not under it
    expect(order.indexOf('strassenmarkierungen.net.b.surf.deck')).toBeGreaterThan(order.indexOf('slot:points'));
    expect(order.indexOf('strassenmarkierungen.net.b.surf.deck')).toBeLessThan(order.indexOf('label-above'));
    // the flat layers themselves are where they were: none of them was added to the labels slot
    r.handle.destroy();
  });
  it('puts the lines on the sources, and steps the flat bridges aside only once they are drawn', () => {
    const r = rig();
    bridgeGroupFootprints.value = { byGroup: new Map([['g', [[[[13, 52], [13.1, 52], [13.1, 52.1], [13, 52]]]]]]), whole: true };
    vi.useFakeTimers();
    deckLines.value = DECK;
    const roads = r.sources.get('strassenmarkierungen.deck-roads') as { features: { properties: Record<string, unknown> }[] };
    expect(roads.features).toHaveLength(1);
    expect(typeof roads.features[0]!.properties.elevation).toBe('string');
    // the sources have their data (the fake says so at once): two frames later the cover is there, not before
    expect(bridgesCovered.value).toBeNull();
    vi.advanceTimersByTime(40);
    expect(bridgesCovered.value).toMatchObject({ complete: true });
    // the flat bridge layers leave the deck's corridors out
    expect(JSON.stringify(r.layers.find((l) => l.id === 'strassenmarkierungen.net.b.surf')!.filter)).toContain('within');
    // the lines go: the twins and the cover go, the flat bridges are back
    deckLines.value = null;
    expect(bridgesCovered.value).toBeNull();
    expect(r.layers.some((l) => l.id.endsWith('.deck'))).toBe(false);
    expect([...r.sources.keys()].some((s) => s.includes('deck'))).toBe(false);
    expect(JSON.stringify(r.layers.find((l) => l.id === 'strassenmarkierungen.net.b.surf')!.filter)).not.toContain('within');
    vi.useRealTimers();
    r.handle.destroy();
  });
});


describe('every layer on the deck lines', () => {
  it('has the profile of its feature and flat ends, hand-built kerbs included (none is drawn flat on the ground, none has a round cap)', () => {
    const r = rig();
    deckLines.value = DECK;
    const decks = r.layers.filter((l) => l.id.endsWith('.deck'));
    expect(decks.length).toBeGreaterThan(8);
    expect(decks.some((l) => l.id.endsWith('net.c.case.deck')) && decks.some((l) => l.id.endsWith('net.b.case.deck'))).toBe(true);
    for (const l of decks) {
      expect(l.layout!['line-elevation-profile'], l.id).toEqual(['get', 'elevation']);
      expect(l.layout!['line-cap'], l.id).toBe('butt');
    }
    r.handle.destroy();
  });
});

describe('the deck twins and the streets of the stage', () => {
  const SURFACES = ['net.b.case.deck', 'net.c.case.deck', 'net.b.surf.deck', 'net.c.surf.deck', 'net.b.mid-a.deck', 'net.c.mid-d.deck'];
  const muted = (log: string[]) => log.filter((l) => l.startsWith('mute ')).map((l) => l.slice(5).replace('strassenmarkierungen.', ''));
  afterEach(() => { roadsChannel.reset(); });

  it('mute the kerb, the surface and the centre lines of the decks while the stage has built the streets, and keep labels, steps and tunnels; they draw again when it has not', () => {
    const r = rig();
    deckLines.value = DECK;
    // no streets on the stage: the twins draw as ever
    expect(roadsChannel.presented.value).toBe(false);
    expect(muted(r.log)).toEqual([]);
    const release = roadsChannel.present();
    expect(roadsChannel.presented.value).toBe(true);
    for (const id of SURFACES) expect(muted(r.log), id).toContain(id);
    // nothing else is muted by it: the dashes of the steps and the tunnel twins stay
    expect(muted(r.log).filter((id) => id.includes('steps') || id.includes('.t.') || id.includes('label'))).toEqual([]);
    release();
    expect(roadsChannel.presented.value).toBe(false);
    for (const id of SURFACES) expect(r.log, id).toContain(`unmute strassenmarkierungen.${id}`);
    r.handle.destroy();
  });
  it('leave the flat bridge layers without any br feature while the stage has the streets, inside the decks\' corridors or not; the footprint logic is back when it has not', () => {
    const r = rig();
    bridgeGroupFootprints.value = { byGroup: new Map([['g', [[[[13, 52], [13.1, 52], [13.1, 52.1], [13, 52]]]]]]), whole: true };
    vi.useFakeTimers();
    deckLines.value = DECK;
    vi.advanceTimersByTime(40);
    const filter = (id: string) => JSON.stringify(r.layers.find((l) => l.id === `strassenmarkierungen.${id}`)!.filter);
    expect(filter('net.b.surf')).toContain('within');
    expect(filter('net.b.surf')).not.toContain('["!=",["get","br"],1]');
    const release = roadsChannel.present();
    for (const id of ['net.b.surf', 'net.c.surf', 'net.b.mid-a']) {
      expect(filter(id), id).toContain('["!=",["get","br"],1]');
      expect(filter(id), id).not.toContain('within');
    }
    // the kerb polygons of the bridges go whole
    expect(filter('net.b.case')).toContain('-9');
    // the arrows and zebras leave out br features and level 0
    expect(filter('oneway')).toContain('["!=",["get","br"],1]');
    expect(filter('oneway')).toContain('["!=",["get","lv"],0]');
    release();
    expect(filter('net.b.surf')).toContain('within');
    expect(filter('net.b.surf')).not.toContain('["!=",["get","br"],1]');
    vi.useRealTimers();
    r.handle.destroy();
  });
  it('mute the twins that come when the stage already has the streets', () => {
    const r = rig();
    const release = roadsChannel.present();
    expect(muted(r.log)).toEqual([]);
    deckLines.value = DECK;
    for (const id of SURFACES) expect(muted(r.log), id).toContain(id);
    release();
    r.handle.destroy();
  });
});

describe('tunnels and steps with the lines there', () => {
  const FP = [[[[13.39, 52.49], [13.41, 52.49], [13.41, 52.51], [13.39, 52.49]]]];
  const TUNNEL_LINES: DeckLines = { lines: [{ id: 't1', group: 'g', line: [[13.4, 52.5], [13.4003, 52.5]], z: [30, 28], kind: 'road', width: 7, mid: '', level: -1 }, { id: 's1', group: '', line: [[13.4, 52.5], [13.4001, 52.5]], z: [30, 33], kind: 'steps', width: 2, mid: '', level: 0 }], groups: [], tunnels: ['t1'] };

  it('has a twin of the flat tunnel layers (under the terrain, never hidden by it) and of the dashes of the steps, nothing for the flat ground roads', () => {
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
    expect(twin('net.steps')).toBeDefined();
    expect(twin('net.steps').paint!['line-dasharray']).toEqual([0.2, 0.2]);
    expect(twin('net.steps').minzoom).toBe(16);
    expect(twin('net.g.surf')).toBeUndefined();
    expect(twin('net.paths')).toBeUndefined();
    const roads = r.sources.get('strassenmarkierungen.deck-roads') as { features: { properties: Record<string, unknown> }[] };
    expect(roads.features.map((f) => f.properties.lv)).toEqual([-1, 0]);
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
