import { describe, expect, it } from 'vitest';
import { buildRoadNet, type RawRoad } from './roadnet';
import { NO_SURVEY, withSurvey, type SurveyTile } from './roadsurvey';

// metres east and north of a place in Berlin
const LON = 13.4, LAT = 52.5, KX = 111320 * Math.cos((LAT * Math.PI) / 180), KY = 111320;
const at = (x: number, y: number) => [LON + x / KX, LAT + y / KY];
const metres = (c: readonly number[]) => [(c[0]! - LON) * KX, (c[1]! - LAT) * KY] as const;
const road = (over: Partial<RawRoad> = {}): RawRoad => ({ cls: 'primary', oneway: 0, level: 0, coords: [at(-200, 0), at(200, 0)], ...over });
const box = (x0: number, y0: number, x1: number, y1: number) => [[at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1), at(x0, y0)]];
const survey = (over: Partial<SurveyTile> = {}): SurveyTile => ({ ...NO_SURVEY, areas: [box(0, -6, 100, 6)], marks: [{ k: 's', line: [at(10, 0), at(90, 0)] }], ...over });
const net = (roads: RawRoad[], s: SurveyTile) => withSurvey(buildRoadNet(roads, LON, LAT), s, LON, LAT);

describe('a survey in the road network', () => {
  it('takes the place of the estimated lines where it was measured, and leaves the rest', () => {
    const r = net([road()], survey());
    const xs = r.marks.features.filter((f) => f.properties.mid === 'b').flatMap((f) => f.geometry.coordinates.map((c) => metres(c)[0]));
    expect(xs.length).toBeGreaterThan(0);
    expect(xs.every((x) => x <= 0 || x >= 100)).toBe(true);
    expect(r.marks.features.filter((f) => f.properties.mid === 's')).toHaveLength(1);
    expect(r.areas.features).toHaveLength(1);
    // the road itself too, on the flat map; the line the 3D streets are built from stays whole
    expect(r.bare!.features).toHaveLength(2);
    expect(r.roads.features).toHaveLength(1);
  });
  it('changes nothing where nothing was surveyed', () => {
    const base = buildRoadNet([road()], LON, LAT);
    expect(withSurvey(base, NO_SURVEY, LON, LAT)).toBe(base);
  });
  it('keeps off a bridge: the lines stop beside it and the carriageway is cut', () => {
    const r = net([road(), road({ level: 1, bridge: true, coords: [at(50, -80), at(50, 80)] })], survey());
    const solid = r.marks.features.filter((f) => f.properties.mid === 's' && !f.properties.br);
    expect(solid).toHaveLength(2);
    expect(solid.flatMap((f) => f.geometry.coordinates).every((c) => Math.abs(metres(c)[0] - 50) > 5)).toBe(true);
    expect(r.areas.features).toHaveLength(2);
  });
  it('keeps off a tunnel, but not off a street that runs over it', () => {
    const tunnel = road({ level: -1, coords: [at(0, 0), at(100, 0)] });
    const alone = net([tunnel], survey());
    expect(alone.areas.features).toHaveLength(0);
    expect(alone.marks.features.filter((f) => f.properties.mid === 's')).toHaveLength(0);
    const over = net([tunnel, road()], survey());
    expect(over.areas.features).toHaveLength(1);
    expect(over.marks.features.filter((f) => f.properties.mid === 's')).toHaveLength(1);
  });
  it('keeps a oneway arrow only where no arrow is painted near', () => {
    const roads = [road({ oneway: 1 })];
    const arrows = (s: SurveyTile) => net(roads, s).arrows.features.filter((f) => { const x = metres(f.geometry.coordinates)[0]; return x > 0 && x < 100; });
    expect(arrows(survey()).length).toBeGreaterThan(0);
    const painted = arrows(survey({ arrows: [{ k: 'l', rot: 90, at: at(30, 2) }, { k: 's', rot: 90, at: at(75, 2) }] }));
    expect(painted.map((f) => f.properties.k ?? 's').sort()).toEqual(['l', 's']);
  });
});
