import { describe, expect, it } from 'vitest';
import { atHeight, distanceM, eyeCamera, eyeOfCamera, viewFromEye, floorAt, footprint, freeSpot, insideBuilding, offsetBy, walkTo, walkView, type Obstacles } from './geometry';

const origin = { lng: 13.4, lat: 52.5 };
const at = (east: number, north: number) => offsetBy(origin, east, north);
const ring = (w: number, s: number, e: number, n: number) => [[w, s], [e, s], [e, n], [w, n], [w, s]].map(([x, y]) => [at(x!, y!).lng, at(x!, y!).lat]);
/** A house from 5 to 15 m east, 20 m long north to south. */
const house: Obstacles = { buildings: [footprint([ring(5, -10, 15, 10)])!], trees: [] };
const R = 0.6;

describe('walkTo', () => {
  it('walks freely where nothing stands', () => {
    expect(distanceM(walkTo(origin, at(0, 3), house, R), at(0, 3))).toBeLessThan(0.01);
  });

  it('stops a body radius before a wall, also on a long step', () => {
    const p = walkTo(origin, at(30, 0), house, R);
    expect(distanceM(p, at(5 - R, 0))).toBeLessThan(0.05);
  });

  it('slides along a wall that is hit at an angle', () => {
    const p = walkTo(at(3, 0), at(9, 4), house, R);
    expect(distanceM(p, at(5 - R, 4))).toBeLessThan(0.1);
  });

  it('keeps clear of a trunk', () => {
    const tree: Obstacles = { buildings: [], trees: [{ ...at(0, 3), r: 0.3 }] };
    const p = walkTo(origin, at(0.1, 3), tree, R);
    expect(distanceM(p, at(0, 3))).toBeGreaterThan(0.3 + R - 0.05);
  });

  it('does not trap whoever is inside a building', () => {
    expect(walkTo(at(10, 0), at(11, 0), house, R)).toEqual(at(11, 0));
  });
});

describe('freeSpot', () => {
  it('leaves a free position alone and puts one inside a house outside', () => {
    expect(freeSpot(origin, house, R)).toEqual(origin);
    expect(insideBuilding(freeSpot(at(7, 0), house, R), house)).toBe(false);
  });
});

describe('heights', () => {
  const low: Obstacles = { buildings: [footprint([ring(5, -10, 15, 10)], 0, 12)!], trees: [] };

  it('blocks below the roof, not above it or under what hangs overhead', () => {
    expect(atHeight(low, 0, 1.8).buildings).toHaveLength(1);
    expect(atHeight(low, 12, 13.8).buildings).toHaveLength(0);
    const arch: Obstacles = { buildings: [footprint([ring(5, -10, 15, 10)], 4, 12)!], trees: [] };
    expect(atHeight(arch, 0, 1.8).buildings).toHaveLength(0);
  });

  it('gives the roof as floor only to who is up there', () => {
    expect(floorAt(at(10, 0), low, 20, 0)).toBe(12);
    expect(floorAt(at(10, 0), low, 3, 0)).toBe(0);
    expect(floorAt(origin, low, 20, 0)).toBe(0);
  });
});

describe('walkView', () => {
  const centreM = (fov: number, zoom: number) => (400 / Math.tan((fov * Math.PI) / 360)) * 40_075_016.686 * Math.cos((52.5 * Math.PI) / 180) / (512 * 2 ** zoom);

  it('looks far ahead, as far as the lowest zoom allows, and clips just before the eye', () => {
    const narrow = walkView(1.7, 52.5, 800, 37);
    expect(centreM(37, narrow.zoom)).toBeCloseTo(600, 0);
    expect(walkView(1.7, 52.5, 800, 97).zoom).toBe(15.6);
    expect(narrow.nearZ * (600 / (400 / Math.tan((37 * Math.PI) / 360)))).toBeCloseTo(0.6, 3);
  });
});

describe('into the walk and out again', () => {
  const view = [800, 36.87] as const;

  it('starts where the map camera is, and leaves it there', () => {
    const { pos, height } = eyeOfCamera(origin, 17, 30, 60, ...view, 2000);
    const back = viewFromEye(pos, height, 30, 60, ...view, 19);
    expect(back.zoom).toBeCloseTo(17, 3);
    expect(distanceM(back.center, origin)).toBeLessThan(0.5);
  });

  it('comes down the line of sight from too far up', () => {
    const { pos, height } = eyeOfCamera(origin, 10, 0, 45, ...view, 2000);
    expect(height).toBe(2000);
    expect(distanceM(pos, origin)).toBeCloseTo(2000, -1);
  });
});

describe('eyeCamera', () => {
  const height = 800, fov = 36.87, zoom = 20.5;
  // what MapLibre does with it: the eye is `distance` behind the centre along the line of sight
  const eyeOf = (c: ReturnType<typeof eyeCamera>) => {
    const distance = ((0.5 * height) / Math.tan((fov * Math.PI) / 360)) * 40_075_016.686 * Math.cos((c.center.lat * Math.PI) / 180) / (512 * 2 ** c.zoom);
    return { alt: c.elevation + distance * Math.cos((c.pitch * Math.PI) / 180), back: distance * Math.sin((c.pitch * Math.PI) / 180) };
  };

  it.each([50, 85, 90, 110])('puts the eye at its height and place at a tilt of %i°', (pitch) => {
    const cam = eyeCamera(origin, 36.7, 90, pitch, zoom, height, fov);
    const eye = eyeOf(cam);
    expect(eye.alt).toBeCloseTo(36.7, 3);
    expect(distanceM(origin, cam.center)).toBeCloseTo(eye.back, 1);
  });
});
