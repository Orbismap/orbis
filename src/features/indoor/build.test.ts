import { readFileSync } from 'node:fs';
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import type { FeatureCollection, Position } from 'geojson';
import { describe, expect, it } from 'vitest';
import { landmarkMask, setBuildingCut, EMPTY_MASK } from '../../data/landmarks';
import { decodeProfile } from '../../ext/profile-codec';
import { buildIndoor, sceneAt, storeyOf } from './build';
import { FLOOR_M, WALL_M } from './measures';
import { readObjects } from './osm';
import { COLOURS, indoorLayers, LAYERS, SOURCES, UNDERGROUND } from './style';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/berlin-hbf.json', import.meta.url), 'utf8')) as FeatureCollection;
const model = buildIndoor(fixture);

function checkRings(rings: Position[][]) {
  for (const r of rings) {
    expect(r.length).toBeGreaterThanOrEqual(4);
    expect(r[0]).toEqual(r[r.length - 1]);
    for (const p of r) expect(p.every(Number.isFinite)).toBe(true);
  }
}

describe('Berlin Hauptbahnhof', () => {
  it('reads every element once', () => {
    const objects = readObjects(fixture);
    expect(new Set(objects.map((o) => `${o.type}/${o.id}`)).size).toBe(objects.length);
    expect(objects.length).toBeLessThan(fixture.features.length);
  });
  it('finds the levels, the station and sensible counts', () => {
    expect(model.levels).toEqual(expect.arrayContaining([-2, -1, 0, 1, 2]));
    expect(model.levels.every(Number.isInteger)).toBe(true);
    expect(model.defaultLevel).toBe(0);
    expect(model.buildings.map((b) => b.id)).toContain(3600565 * 10 + 3);
    expect(model.center[0]).toBeCloseTo(13.369, 2);
    expect(model.center[1]).toBeCloseTo(52.525, 2);
    const s = model.stats;
    expect(s.areas).toBeGreaterThan(100);
    expect(s.walls).toBeGreaterThan(500);
    expect(s.doorsCutting).toBeGreaterThan(10);
    expect(s.doorsCutting).toBeLessThanOrEqual(s.doors);
    expect(s.stairWays).toBeGreaterThan(100);
    expect(s.flights).toBeGreaterThan(80);
    expect(s.flights + s.flatWays).toBe(s.stairWays);
    expect(s.treads).toBeGreaterThan(1000);
    expect(s.treads).toBeLessThan(8000);
  });
  it('keeps to the station: the apartment houses further east get no floor, walls or cut', () => {
    const apartments = [642579680, 1576368267].map((id) => readObjects(fixture).find((o) => o.type === 'way' && o.id === id)!);
    for (const o of apartments) {
      expect(o.area).toBeDefined();
      const ids = [o.id * 10 + 2];
      expect(model.buildings.map((b) => b.id)).not.toContain(ids[0]);
      expect(model.cut.ids.has(ids[0]!)).toBe(false);
      const inner = o.area![0]![0]![0]!;
      expect(model.venue.reaches([[model.frame.to(inner)]])).toBe(false);
      const [x, y] = model.frame.to(inner);
      for (const level of model.levels) for (const poly of [...storeyOf(model, level).floor, ...storeyOf(model, level).walls]) expect(Math.min(...poly[0]!.map((p) => Math.hypot(p[0] - x, p[1] - y)))).toBeGreaterThan(40);
    }
    expect(model.buildings.map((b) => b.id)).toEqual([3600565 * 10 + 3]);
    expect(model.bounds[2]).toBeLessThan(13.3718);
  });
  it.each(model.levels)('draws level %s without broken geometry', (level) => {
    const scene = sceneAt(model, level);
    expect(scene.solid.features.length).toBeGreaterThan(0);
    for (const f of [...scene.solid.features, ...scene.stairs.features]) {
      checkRings(f.geometry.type === 'Polygon' ? f.geometry.coordinates : f.geometry.coordinates.flat());
      const { base, height } = f.properties;
      expect(base).toBeGreaterThanOrEqual(0);
      expect(height).toBeGreaterThan(base);
      expect(height).toBeLessThan(30);
      expect(COLOURS.dark[f.properties.tint]).toBeDefined();
    }
    for (const f of scene.stairs.features) if (f.properties.tint === 'step' || f.properties.tint === 'escalator') expect(f.properties.base).toBeGreaterThanOrEqual(FLOOR_M - 1e-9);
    for (const f of scene.rails.features) {
      const run = decodeProfile(f.properties.elevation)[0]!;
      expect(run.relative).toBe(true);
      expect(run.points).toHaveLength(f.geometry.coordinates.length);
    }
  });
  it.each(model.levels)('gives level %s a floor with merged walls, without a failed operation', (level) => {
    const storey = storeyOf(model, level);
    expect(storey.failed).toBe(0);
    expect(storey.floor.length).toBeGreaterThan(0);
    expect(storey.floor.length).toBeLessThan(15);
    // merged: far fewer polygons than wall edges
    expect(storey.walls.length).toBeGreaterThan(0);
    expect(storey.walls.length).toBeLessThan(200);
    expect(storeyOf(model, level)).toBe(storey);
  });
  it('has floors and walls on every level, steps and handrails on the ground floor', () => {
    const tints = (level: number) => new Set([...sceneAt(model, level).solid.features, ...sceneAt(model, level).stairs.features].map((f) => f.properties.tint));
    expect([...tints(0)]).toEqual(expect.arrayContaining(['floor', 'wall', 'corridor', 'elevator', 'step', 'nose', 'stringer', 'escalator', 'comb', 'balustrade', 'rail', 'well', 'parapet', 'chevron', 'flat']));
    const hints = sceneAt(model, 0).labels.features.filter((l) => l.properties.kind === 'hint');
    expect(hints.length).toBeGreaterThan(5);
    expect(new Set(hints.map((h) => h.properties.text))).toContain('nach U1');
    expect([...tints(-2)]).toEqual(expect.arrayContaining(['floor', 'wall']));
    expect(sceneAt(model, 0).rails.features.length).toBeGreaterThan(0);
  });
  it('shows tracks with rails, platform edges, columns and elevator shafts', () => {
    expect(model.stats.tracks).toBeGreaterThan(20);
    expect(model.stats.platformEdges).toBeGreaterThanOrEqual(12);
    const of = (level: number, tint: string) => sceneAt(model, level).solid.features.filter((f) => f.properties.tint === tint);
    for (const level of [-2, 2]) {
      expect(of(level, 'track').length).toBe(of(level, 'bed').length * 2);
      expect(of(level, 'bed').length).toBeGreaterThan(5);
      expect(of(level, 'edge').length).toBeGreaterThan(3);
      expect(of(level, 'platform')[0]!.properties.height).toBeGreaterThan(of(level, 'bed')[0]!.properties.height);
    }
    expect(of(0, 'shaft').length).toBeGreaterThan(of(0, 'elevator').length);
    expect(model.edges.map((e) => e.ref)).toEqual(expect.arrayContaining(['1', '8', '11', '16']));
  });
  it('draws columns, mapped as areas, closed ways or nodes, at full wall height', () => {
    const f = (type: 'way' | 'node', id: number, geometry: object, tags: object) => ({ type: 'Feature', geometry, properties: { '@type': type, '@id': id, ...tags } });
    const box = (x: number, y: number, w: number) => [[x, y], [x + w, y], [x + w, y + w], [x, y + w], [x, y]];
    const plan = buildIndoor({ type: 'FeatureCollection', features: [
      f('way', 1, { type: 'Polygon', coordinates: [box(13, 52, 0.0002)] }, { indoor: 'room', level: '0' }),
      f('way', 2, { type: 'LineString', coordinates: box(13.00005, 52.00005, 0.000005) }, { indoor: 'column', level: '0' }),
      f('node', 3, { type: 'Point', coordinates: [13.0001, 52.0001] }, { indoor: 'column' }),
      f('node', 4, { type: 'Point', coordinates: [13.01, 52.0001] }, { indoor: 'column' }),
    ] } as unknown as FeatureCollection);
    const columns = sceneAt(plan, 0).solid.features.filter((c) => c.properties.tint === 'column');
    expect(columns).toHaveLength(2);
    for (const c of columns) expect(c.properties.height - c.properties.base).toBe(WALL_M);
  });
  it('labels each level: places with badges, track numbers, and where to go up or down', () => {
    expect(model.stats.places).toBeGreaterThan(10);
    const of = (level: number, kind: string) => sceneAt(model, level).labels.features.filter((l) => l.properties.kind === kind).map((l) => l.properties);
    expect(of(0, 'place').length).toBeGreaterThan(5);
    expect(of(0, 'place').every((p) => p.icon && p.type && p.osm && p.title)).toBe(true);
    expect(of(0, 'fixture').map((p) => p.type)).toEqual(expect.arrayContaining(['Aufzug', 'Rolltreppe', 'Treppe', 'Eingang']));
    expect(new Set(of(2, 'platform').map((p) => p.text))).toContain('Gleis 11');
    expect(new Set(of(-2, 'platform').map((p) => p.text))).toContain('Gleis 1');
    expect(of(-2, 'platform').map((p) => p.text)).not.toContain('Gleis 11');
    // badges of one kind do not pile up
    const lifts = sceneAt(model, 0).labels.features.filter((l) => l.properties.type === 'Aufzug').map((l) => model.frame.to(l.geometry.coordinates));
    lifts.forEach((a, i) => lifts.slice(i + 1).forEach((b) => expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeGreaterThanOrEqual(4)));
  });
  it('cuts the station and its roofs out of the basemap beside the landmarks', () => {
    expect(model.cut.footprints.length).toBeGreaterThan(model.buildings.length);
    expect(model.cut.boxes).toHaveLength(model.cut.footprints.length);
    const other = { ids: new Set([12]), boxes: [[0, 0, 1, 1] as const], footprints: [{ geometry: [], ids: [12] }] };
    setBuildingCut('landmarks', other);
    setBuildingCut('indoor', model.cut);
    expect(landmarkMask.value.footprints).toHaveLength(model.cut.footprints.length + 1);
    setBuildingCut('landmarks', EMPTY_MASK);
    expect(landmarkMask.value).toBe(model.cut);
    setBuildingCut('indoor', EMPTY_MASK);
    expect(landmarkMask.value).toBe(EMPTY_MASK);
  });
});

describe('indoor layers', () => {
  it('dims the basemap under the plan only below ground', () => {
    const layers = indoorLayers(true);
    expect(layers[0]!.id).toBe(LAYERS.dim);
    expect(layers[1]!.id).toBe(LAYERS.footprints);
    for (const id of UNDERGROUND) expect(layers.find((l) => l.id === id)!.layout!.visibility).toBe('none');
  });
  it('shades walls towards their foot and grows them with the zoom, floors and rooms not', () => {
    const paint = (id: string) => indoorLayers(false).find((l) => l.id === id)!.paint as Record<string, unknown>;
    expect(paint(LAYERS.ground)['fill-extrusion-vertical-gradient']).toBe(false);
    expect(paint(LAYERS.walls)['fill-extrusion-vertical-gradient']).toBe(true);
    expect(JSON.stringify(paint(LAYERS.walls)['fill-extrusion-height'])).toContain('["zoom"],16');
    expect(Object.keys(COLOURS.light)).toEqual(expect.arrayContaining(Object.keys(COLOURS.dark)));
  });
  for (const dark of [true, false]) {
    it(`are valid (${dark ? 'dark' : 'light'})`, () => {
      const empty = { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, tolerance: 0, maxzoom: 21 };
      const layers = indoorLayers(dark).map((l) => {
        const { 'line-elevation-profile': profile, ...layout } = (l.layout ?? {}) as Record<string, unknown>;
        // the fork's property, unknown to the upstream spec
        if (l.id === LAYERS.rails) expect(profile).toEqual(['get', 'elevation']);
        return { ...l, layout };
      });
      const style = { version: 8, sources: Object.fromEntries(Object.values(SOURCES).map((id) => [id, empty])), layers };
      expect(validateStyleMin(style as never).map((e) => e.message)).toEqual([]);
    });
  }
});
