import { signal } from '@preact/signals';
import { describe, expect, it } from 'vitest';
import { validateStyleMin, type StyleSpecification } from '@maplibre/maplibre-gl-style-spec';
import type { LayerContext } from '../layers/types';
import { osmPlantFilter, osmPlantParts } from '../data/oimPlants';
import { vectorTileLayer } from './vectortiles';
import stromnetz from '../layers/infrastruktur/stromnetz';
import telekomnetz from '../layers/infrastruktur/telekomnetz';
import vermittlungsstellen from '../layers/infrastruktur/vermittlungsstellen';
import oelgasleitungen from '../layers/infrastruktur/oelgasleitungen';
import wasserleitungen from '../layers/wasser/wasserleitungen';
import wasserwerke from '../layers/wasser/wasserwerke';
import stauseen from '../layers/wasser/stauseen';
import strassenbilder from '../layers/medien/strassenbilder';

/** Mounts a layer against a recording fake engine and returns what it would add to the map. */
async function specsOf(def: Pick<typeof stromnetz, 'id' | 'options' | 'mount'>, chosen: Record<string, string | boolean> = {}) {
  const sources: Record<string, unknown> = {};
  const layers: Record<string, unknown>[] = [];
  const ml = { getLayer: () => undefined, setFilter() {}, on() {}, off() {}, getSource: () => undefined, getZoom: () => 10 };
  const engine = {
    ml, addSource: (id: string, s: unknown) => { sources[id] = s; }, addLayer: (l: Record<string, unknown>) => { layers.push(l); },
    remove() {}, onPick: () => () => {},
  };
  const ctx = {
    id: def.id, map: engine, signal: new AbortController().signal, opacity: signal(1), options: signal({ ...Object.fromEntries((def.options ?? []).map((o) => [o.id, o.default])), ...chosen }),
    key: () => signal('MLY|1|test'),
    time: signal(0), status() {}, selection: signal(null), select() {},
  } as unknown as LayerContext;
  const handle = await def.mount(ctx);
  handle.destroy();
  return { sources, layers };
}

describe('OpenInfraMap layers', () => {
  for (const def of [stromnetz, telekomnetz, vermittlungsstellen, oelgasleitungen, wasserleitungen, wasserwerke, stauseen]) {
    it(`${def.id}: layer specs are a valid style`, async () => {
      const { sources, layers } = await specsOf(def);
      expect(layers.length).toBeGreaterThan(1);
      const style = { version: 8, sources: sources as StyleSpecification['sources'], layers: layers as StyleSpecification['layers'] } as StyleSpecification;
      expect(validateStyleMin(style).map((e) => e.message)).toEqual([]);
    });
  }
  for (const fuel of ['all', 'wind', 'solar', 'hydro', 'biomass', 'other', 'storage']) {
    it(`kraftwerke (OSM, Energieträger ${fuel}): plant parts are a valid style`, async () => {
      const def = {
        id: 'kw', options: undefined,
        mount: (ctx: LayerContext) => vectorTileLayer(ctx, { tiles: 'https://x/{z}/{x}/{y}.pbf', attribution: 'x', parts: osmPlantParts(osmPlantFilter(fuel, 5)), describe: () => ({ title: 'x', facts: [] }) }),
      };
      const { sources, layers } = await specsOf(def);
      const style = { version: 8, sources: sources as StyleSpecification['sources'], layers: layers as StyleSpecification['layers'] } as StyleSpecification;
      expect(layers.length).toBeGreaterThan(3);
      expect(validateStyleMin(style).map((e) => e.message)).toEqual([]);
    });
  }
});

describe('Straßenbilder', () => {
  for (const abdeckung of ['beste', 'alle', 'fehlend']) {
    it(`${abdeckung}: valid style, lines over the 3D streets`, async () => {
      const { sources, layers } = await specsOf(strassenbilder, { abdeckung });
      const style = { version: 8, sources: sources as StyleSpecification['sources'], layers: layers as StyleSpecification['layers'] } as StyleSpecification;
      // the two properties of the MapLibre fork are unknown to the upstream validator
      expect(validateStyleMin(style).map((e) => e.message).filter((m) => !/unknown property "line-(elevation-profile|depth-occlusion-factor)"/.test(m))).toEqual([]);
      const pano = layers.find((l) => l.id === 'strassenbilder.pano') as { layout: Record<string, unknown>; paint: Record<string, unknown> };
      expect(pano.layout['line-elevation-profile']).toBeTruthy();
      expect(pano.paint['line-depth-occlusion-factor']).toBe(0);
      expect(layers.some((l) => l.id === 'strassenbilder.gaps')).toBe(abdeckung === 'fehlend');
      // far out the carpet of dots, ending where the lines begin; the huge line tiles below are never asked for
      const dots = layers.find((l) => l.id === 'strassenbilder.far.dots') as { maxzoom: number };
      const lines = sources['strassenbilder-src'] as { minzoom: number };
      expect(lines.minzoom).toBeGreaterThanOrEqual(10);
      expect(dots.maxzoom).toBe(lines.minzoom);
      expect((sources['strassenbilder.far-src'] as { maxzoom: number }).maxzoom).toBe(5);
    });
  }
});
