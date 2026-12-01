import { describe, expect, it } from 'vitest';
import { pickOrt, sameName, tilesNear, toOrt, type Ort } from './orte';

const o = (name: string | undefined, lng: number, lat: number, id = 'n1'): Ort => ({ id, lng, lat, category: 'essen', name });

describe('toOrt', () => {
  it('reads the fields of the tiles; the id gets the letter of the OSM type', () => {
    expect(toOrt(13.3, 52.5, { id: 5, osm: 'w', cat: 'cafe', name: 'Bar', hours: 'Mo-Fr 09:00-18:00', wheelchair: 'yes', phone: '+49 30 1', cuisine: 'coffee_shop', addr: 'Weg 1, 10115 Berlin' })).toMatchObject({ id: 'w5', category: 'cafe', name: 'Bar', hours: 'Mo-Fr 09:00-18:00', wheelchair: 'yes', phone: '+49 30 1', cuisine: 'coffee_shop', address: 'Weg 1, 10115 Berlin' });
    expect(toOrt(0, 0, { id: 7, cat: 'wc' })?.id).toBe('n7'); // no osm field = a node
  });
  it('drops records without id or category, and unknown wheelchair values', () => {
    expect(toOrt(0, 0, { name: 'x' })).toBeNull();
    expect(toOrt(0, 0, { cat: 'wc' })).toBeNull();
    expect(toOrt(0, 0, { id: 1, cat: 'wc', wheelchair: 'maybe' })?.wheelchair).toBeUndefined();
  });
});

describe('sameName', () => {
  it('ignores case, accents and punctuation, accepts one holding the other', () => {
    expect(sameName('Café Einstein', 'cafe einstein')).toBe(true);
    expect(sameName('Aral', 'Aral Tankstelle')).toBe(true);
    expect(sameName('Aral', 'Shell')).toBe(false);
    expect(sameName('', 'Shell')).toBe(false);
  });
});

describe('pickOrt', () => {
  const near = o('Apotheke am Markt', 13.4, 52.5, 'n1');
  const far = o('Apotheke am Markt', 13.41, 52.5, 'n2'); // ~700 m
  it('takes the nearest record with a fitting name', () => {
    expect(pickOrt([far, near], 'Apotheke am Markt', 13.4001, 52.5)?.id).toBe('n1');
  });
  it('ignores a fitting name that is too far', () => {
    expect(pickOrt([far], 'Apotheke am Markt', 13.4, 52.5)).toBeNull();
  });
  it('does not take a neighbour with another name', () => {
    expect(pickOrt([o('Bäckerei', 13.4, 52.5)], 'Apotheke am Markt', 13.4, 52.5)).toBeNull();
  });
  it('without a title, only a record on the pin counts', () => {
    expect(pickOrt([o('Bäckerei', 13.4, 52.5)], undefined, 13.40005, 52.5)?.name).toBe('Bäckerei');
    expect(pickOrt([o('Bäckerei', 13.4, 52.5)], undefined, 13.401, 52.5)).toBeNull();
  });
});

describe('tilesNear', () => {
  it('is one tile in the middle and four at a corner', () => {
    expect(tilesNear(13.4, 52.52)).toHaveLength(1);
    // exactly on a tile corner: x tile 8800, y tile 5370 at zoom 14
    const lng = (8800 / 2 ** 14) * 360 - 180;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * 5370) / 2 ** 14))) * 180) / Math.PI;
    expect(tilesNear(lng + 1e-6, lat - 1e-6)).toHaveLength(4);
  });
});
