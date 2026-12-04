import { describe, expect, it } from 'vitest';
import { POI_ICON_SPECS } from '../../map/poi';
import { POI_GLYPHS } from '../../render/poi-icon-paths';
import { FIXTURE_ICONS, fixtureOf, placeOf, roomNameOf, trackLabels } from './labels';
import type { OsmObject, Tags } from './osm';

const node = (tags: Tags): OsmObject => ({ type: 'node', id: 7, tags, point: [13, 52] });

describe('places', () => {
  it('takes badge and kind from the basemap\'s categories', () => {
    const p = placeOf(node({ amenity: 'fast_food', name: 'Imbiss', level: '0' }))!;
    expect(p).toMatchObject({ icon: 'poi-fastfood', type: 'Fast Food', name: 'Imbiss', osm: 'node/7' });
    expect(POI_ICON_SPECS.map((s) => s.id)).toContain(p.icon);
    expect(placeOf(node({ shop: 'tobacco', level: '1' }))!.icon).toBe('poi-store');
  });
  it('leaves out furniture, places without a level and nameless ones of unknown kind', () => {
    expect(placeOf(node({ amenity: 'bench', level: '0' }))).toBeNull();
    expect(placeOf(node({ shop: 'kiosk' }))).toBeNull();
    expect(placeOf(node({ office: 'whatever', level: '0' }))).toBeNull();
    expect(placeOf(node({ office: 'whatever', name: 'Büro', level: '0' }))!.icon).toBe('poi-other');
  });
});

describe('fixtures and names', () => {
  it('knows elevators, toilets and entrances; only entrances may lack a level', () => {
    expect(fixtureOf(node({ highway: 'elevator', level: '0;1' }))!.kind).toBe('elevator');
    expect(fixtureOf(node({ amenity: 'toilets', level: '-1' }))!.kind).toBe('toilets');
    expect(fixtureOf(node({ entrance: 'main' }))!.levels).toEqual([0]);
    expect(fixtureOf(node({ highway: 'elevator' }))).toBeNull();
    expect(fixtureOf(node({ door: 'yes', level: '0' }))).toBeNull();
    for (const icon of FIXTURE_ICONS) expect(POI_GLYPHS[icon.glyph], icon.id).toBeTypeOf('string');
  });
  it('names rooms', () => {
    const area: OsmObject = { type: 'way', id: 1, tags: { indoor: 'room', name: 'Lounge', level: '1' }, area: [[[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]]] };
    expect(roomNameOf(area)).toMatchObject({ name: 'Lounge', at: [1, 1] });
    expect(roomNameOf(node({ indoor: 'room', name: 'x', level: '0' }))).toBeNull();
  });
  it('repeats a track number along a long platform', () => {
    const labels = trackLabels([{ line: [[0, 0], [100, 0], [240, 0]], level: 2, ref: '11' }, { line: [[0, 0], [10, 0]], level: 2, ref: '' }]);
    expect(labels.map((l) => l.at[0])).toEqual([40, 120, 200]);
    expect(labels[0]!.text).toBe('Gleis 11');
  });
});
