import { readFileSync } from 'node:fs';
import type { FeatureCollection } from 'geojson';
import { describe, expect, it } from 'vitest';
import { shapedAt, SHAPE_M_PER_DEG } from '../../map/shape-dem';
import { demPixel } from '../../map/dem-sample';
import { buildIndoor } from './build';
import { median, venuePad } from './ground';
import { PAD_BLEND_M } from './measures';
import { groundOutline, outlineSamples } from './outline';

const model = buildIndoor(JSON.parse(readFileSync(new URL('./fixtures/berlin-hbf.json', import.meta.url), 'utf8')) as FeatureCollection);

describe('ground under a venue', () => {
  const rings = groundOutline(model);
  it('takes the ground floor\'s outline and samples it all round', () => {
    expect(rings.length).toBeGreaterThan(0);
    const samples = outlineSamples(model, rings);
    expect(samples.length).toBeGreaterThan(40);
    expect(samples.length).toBeLessThan(600);
  });
  it('is level inside, meets the terrain around it and leaves the rest alone', () => {
    const pad = venuePad('v:test', rings, 35);
    const station = model.center;
    expect(shapedAt([pad], station[0], station[1], 31)).toBe(35);
    expect(shapedAt([pad], station[0], station[1], 44)).toBe(35);
    expect(shapedAt([pad], station[0] + 0.02, station[1], 31)).toBe(31);
    // just north of the northernmost edge: between the pad and the ground
    const north = rings.flat().reduce((a, b) => (b[1] > a[1] ? b : a));
    const near = shapedAt([pad], north[0], north[1] + 4 / SHAPE_M_PER_DEG, 25);
    expect(near).toBeGreaterThan(25);
    expect(near).toBeLessThan(35);
    expect(north[1] + PAD_BLEND_M / SHAPE_M_PER_DEG).toBeLessThanOrEqual(pad.box[3] + 1e-12);
  });
  it('takes the middle height and finds the pixel of a place', () => {
    expect(median([40, 31, 33, Number.NaN])).toBe(33);
    expect(median([])).toBeUndefined();
    const p = demPixel([0.0001, -0.0001], 1);
    expect(p).toMatchObject({ x: 1, y: 1, index: 0 });
  });
});
