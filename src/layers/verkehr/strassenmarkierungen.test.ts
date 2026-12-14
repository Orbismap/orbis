import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, it } from 'vitest';
import type { RoadNet } from '../../render/roadnet';
import { metres, pxPerMetre16, roadNetSample, roadSignature } from './strassenmarkierungen';

describe('Straßenmarkierungen rebuild', () => {
  const road = (x: number, cls = 'residential') => ({ cls, oneway: 0, level: 0, coords: [[x, 48], [x + 0.001, 48.001]] });
  it('knows the same roads again in any order, and notices a change', () => {
    expect(roadSignature([road(2), road(3)])).toBe(roadSignature([road(3), road(2)]));
    expect(roadSignature([road(2), road(3)])).not.toBe(roadSignature([road(2)]));
    expect(roadSignature([road(2)])).not.toBe(roadSignature([road(2, 'primary')]));
  });
});

describe('Straßenmarkierungen scale', () => {
  it('px per metre at zoom 16 grows with the latitude', () => {
    expect(pxPerMetre16(0)).toBeCloseTo(0.8373, 4);
    expect(pxPerMetre16(60)).toBeCloseTo(1.6746, 3);
  });
  it('metres() doubles per zoom level, with an optional pixel floor', () => {
    const e = metres(6, 1.3) as unknown as [string, unknown, unknown, ...number[]];
    expect(e[4]).toBeCloseTo(7.8);
    expect(e[6]).toBeCloseTo(31.2);
    expect(e[8]).toBeCloseTo(499.2);
    expect((metres(0.2, 1.3, 0.7) as unknown as number[])[4]).toBe(0.7);
  });
  it('produces valid style expressions (constants, data-driven width and offset)', () => {
    const style = {
      version: 8, sources: { s: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } },
      layers: [
        { id: 'a', type: 'line', source: 's', paint: { 'line-width': metres(6, 1.3), 'line-offset': metres(-3, 1.3), 'line-dasharray': [15, 30] } },
        { id: 'b', type: 'line', source: 's', paint: { 'line-width': metres(['get', 'w'] as never, 1.3), 'line-offset': metres(['get', 'off'] as never, 1.3) } },
      ],
    };
    expect(validateStyleMin(style as never)).toEqual([]);
  });
});

describe('Straßen & Brücken: the network for the 3D stage', () => {
  const line = (x: number, lv = 0) => ({ type: 'Feature' as const, geometry: { type: 'LineString' as const, coordinates: [[x, 48], [x + 0.001, 48]] }, properties: { cls: 'minor', rank: 3, w: 5, ow: 0, mid: 'd' as const, lv, pth: 0, br: 0 } });
  const none = { type: 'FeatureCollection' as const, features: [] };
  const net = {
    kerbs: none, areas: none,
    roads: { type: 'FeatureCollection' as const, features: [line(2), line(5), line(2, -1)] },
    marks: { type: 'FeatureCollection' as const, features: [{ type: 'Feature' as const, geometry: { type: 'LineString' as const, coordinates: [[2, 48], [2.001, 48]] }, properties: { mid: 'd' as const, lv: 0, br: 0 } }] },
    arrows: { features: [{ geometry: { coordinates: [2.0005, 48] }, properties: { rot: 90, lv: 0, br: 0 } }] },
    zebras: { features: [{ geometry: { coordinates: [[[[2, 48], [2.0001, 48], [2.0001, 48.0001], [2, 48.0001], [2, 48]]]] }, properties: { lv: 0, br: 0 } }] },
  } as unknown as RoadNet;
  it('takes what lies in the box, leaves out what is below ground, keeps four corners per stripe', () => {
    const s = roadNetSample(net, [1.9, 47.9, 2.1, 48.1], 'n1');
    expect(s.roads).toHaveLength(1);
    expect(s.roads[0]).toMatchObject({ cls: 'minor', width: 5, level: 0, path: false, bridge: false });
    expect(s.marks).toHaveLength(1);
    expect(s.arrows[0]!.rot).toBe(90);
    expect(s.zebras[0]!.stripes[0]).toHaveLength(4);
  });
  it('gives the steps the hint tiles list their tread count, incline and handrail, and no other road any', () => {
    const steps = { type: 'Feature' as const, geometry: { type: 'LineString' as const, coordinates: [[2, 48], [2.0001, 48]] }, properties: { cls: 'steps', rank: 9, w: 1.8, ow: 0, mid: '' as never, lv: 0, pth: 1, br: 0 } };
    const withSteps: RoadNet = { ...net, roads: { type: 'FeatureCollection' as const, features: [line(2), steps] } };
    const hints = [{ areas: [], lines: [], steps: [{ line: [[2, 48.000001], [2.0001, 48.000001]] as [number, number][], stepCount: 12, incline: 'up' as const, handrail: 'both' as const }] }];
    const s = roadNetSample(withSteps, [1.9, 47.9, 2.1, 48.1], 'n1', hints);
    expect(s.roads.find((r) => r.cls === 'steps')?.hints).toEqual({ stepCount: 12, incline: 'up', handrail: 'both' });
    expect(s.roads.find((r) => r.cls === 'minor')?.hints).toBeUndefined();
    // without hint tiles the sample is what it was
    expect(roadNetSample(withSteps, [1.9, 47.9, 2.1, 48.1], 'n1').roads.every((r) => !('hints' in r))).toBe(true);
  });
});
