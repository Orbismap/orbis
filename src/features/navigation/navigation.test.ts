import { describe, expect, it } from 'vitest';
import { bearing, cameraPlan, distanceParts, durationParts, headingAt, pointAt, progressAt, remainingLine, snap } from './guide';
import { parseNavRoutes, type OsrmNavJson } from './route';
import { isNight, sunElevation } from './sun';
import { bucketFor, nextVoiceMode, phrase, spokenDistance } from './voice';
import { parseMaxspeed, parseWays } from './speedlimit';

// A straight road north (0.001° ≈ 111 m per coordinate) with a left turn, a name change nobody needs to hear about,
// a highway exit with a number and a sign, and the arrival.
const lane = (valid: boolean, ...indications: string[]) => ({ valid, indications });
const step = (type: string, distance: number, over: object = {}, modifier?: string, at: [number, number] = [0, 0]) => ({
  distance, duration: distance / 10, name: '', maneuver: { type, ...(modifier ? { modifier } : {}), location: at }, intersections: [{}], ...over,
});
const json: OsrmNavJson = {
  code: 'Ok',
  routes: [{
    distance: 1000, duration: 100,
    geometry: { coordinates: [[10, 50], [10, 50.0027], [10, 50.0054], [10, 50.009]] },
    legs: [{ steps: [
      step('depart', 300, { name: 'Hauptstraße' }, undefined, [10, 50]),
      step('new name', 300, { name: 'Bahnhofstraße' }, 'straight', [10, 50.0027]),
      step('turn', 200, { name: 'Ring', intersections: [{ lanes: [lane(false, 'left'), lane(true, 'straight'), lane(true, 'straight', 'right')] }] }, 'right', [10, 50.0054]),
      step('off ramp', 200, { name: 'A 7', ref: 'A 7', exits: '54C', destinations: 'Hamburg, Kassel' }, 'slight right', [10, 50.0072]),
      step('arrive', 0, { name: 'Ziel' }, 'left', [10, 50.009]),
    ] }],
  }],
};

describe('route steps', () => {
  const r = parseNavRoutes(json, 'car')[0]!;

  it('drops steps that only change a road name', () => {
    expect(r.steps.map((s) => s.arrow)).toEqual(['depart', 'right', 'ramp-right', 'arrive-left']);
    // their distance goes to the step before, so the sums still match the line
    expect(r.steps[0]!.distance).toBeCloseTo(600 * (r.cum.at(-1)! / 1000), 0);
  });

  it('writes the banner and the sentence', () => {
    expect(r.steps[1]).toMatchObject({ title: 'Rechts abbiegen', road: 'Ring', spoken: 'rechts abbiegen auf Ring' });
    // highways: the exit number and the direction sign, which Google shows too late
    expect(r.steps[2]).toMatchObject({ title: 'Ausfahrt 54C', road: 'Richtung Hamburg', ref: 'A 7' });
    expect(r.steps[3]!.title).toBe('Ziel erreicht, links');
  });

  it('keeps lanes only when some are valid and some are not', () => {
    expect(r.steps[1]!.lanes?.map((l) => l.valid)).toEqual([false, true, true]);
    expect(r.steps[2]!.lanes).toBeUndefined();
  });

  it('throws a readable error without a route', () => {
    expect(() => parseNavRoutes({ code: 'NoRoute' }, 'car')).toThrow('Keine Route gefunden');
  });
});

describe('guidance', () => {
  const r = parseNavRoutes(json, 'car')[0]!;
  const end = r.cum.at(-1)!;

  it('finds the nearest point and does not jump to a far pass of a looping route', () => {
    const s = snap(r, [10.00005, 50.0027]);
    expect(s.dist).toBeLessThan(10);
    expect(s.along).toBeCloseTo(r.cum[1]!, -1);
    // a route that comes back over itself: the hint keeps the position on the first pass
    const loop = { coords: [[0, 0], [0, 0.01], [0.00001, 0.005], [0.00001, 0]] as [number, number][], cum: [0, 1113, 1668, 2224] };
    expect(snap(loop, [0, 0.005], 400).along).toBeLessThan(700);
    expect(snap(loop, [0, 0.005], 1900).along).toBeGreaterThan(1500);
  });

  it('reports the next maneuver, the distance to it and what is left', () => {
    const p = progressAt(r, 100);
    expect(p.step.arrow).toBe('right');
    expect(p.toStep).toBeCloseTo(r.steps[1]!.start - 100, 5);
    expect(p.remaining).toBeCloseTo(end - 100, 5);
    expect(p.remainingTime).toBeGreaterThan(0);
    expect(p.remainingTime).toBeLessThan(r.duration);
  });

  it('warns of a second maneuver that follows closely ("Dann")', () => {
    const p = progressAt(r, r.steps[1]!.start - 50);
    expect(p.then?.arrow).toBe('ramp-right'); // 200 m after the turn
    expect(progressAt(r, r.steps[3]!.start - 5).then).toBeUndefined(); // nothing comes after the arrival
  });

  it('ends on the arrival', () => {
    const p = progressAt(r, end - 5);
    expect(p.step.last).toBe(true);
    expect(p.toStep).toBeLessThan(10);
  });

  it('points along the line', () => {
    expect(pointAt(r, 0)).toEqual([10, 50]);
    expect(pointAt(r, end + 100)).toEqual([10, 50.009]);
    expect(headingAt(r, 100)).toBeCloseTo(0, 0);
    expect(bearing([0, 0], [1, 0])).toBeCloseTo(90, 0);
    const rest = remainingLine(r, 350);
    expect(rest[0]![1]).toBeGreaterThan(50.0027);
    expect(rest.at(-1)).toEqual([10, 50.009]);
  });
});

describe('formats', () => {
  it('splits distances into number and unit', () => {
    expect(distanceParts(34)).toEqual({ value: '30', unit: 'm' });
    expect(distanceParts(320)).toEqual({ value: '300', unit: 'm' });
    expect(distanceParts(1540)).toEqual({ value: '1,5', unit: 'km' });
    expect(distanceParts(23_000)).toEqual({ value: '23', unit: 'km' });
  });
  it('splits durations', () => {
    expect(durationParts(20)).toEqual([{ value: '1', unit: 'Min.' }]);
    expect(durationParts(3900)).toEqual([{ value: '1', unit: 'Std.' }, { value: '5', unit: 'Min.' }]);
  });
});

describe('camera', () => {
  it('zooms out with speed and pulls back before lane changes, then in for the turn', () => {
    expect(cameraPlan(8, 500, false).zoom).toBeGreaterThan(cameraPlan(33, 500, false).zoom);
    expect(cameraPlan(14, 400, true).zoom).toBeLessThan(cameraPlan(14, 400, false).zoom);
    expect(cameraPlan(14, 80, true).zoom).toBeGreaterThan(cameraPlan(14, 400, false).zoom);
    expect(cameraPlan(3, 100, false, 'foot').zoom).toBeGreaterThan(17.5);
  });
});

describe('voice', () => {
  const r = parseNavRoutes(json, 'car')[0]!;
  it('announces earlier when faster', () => {
    expect(bucketFor(900, 10)).toBe(-1);
    expect(bucketFor(700, 15)).toBe(0);
    expect(bucketFor(500, 30)).toBe(1);
    expect(bucketFor(60, 30)).toBe(2);
  });
  it('says distance, maneuver and the one after it', () => {
    expect(phrase(r.steps[1]!, 320, false)).toBe('In 300 Metern rechts abbiegen auf Ring.');
    expect(phrase(r.steps[1]!, 40, true, r.steps[2])).toBe('Rechts abbiegen auf Ring. Danach die Ausfahrt 54C nehmen Richtung Hamburg.');
    expect(spokenDistance(1500)).toBe('1,5 Kilometern');
    expect(spokenDistance(1000)).toBe('einem Kilometer');
  });
  it('cycles on, alerts only, off', () => {
    expect(nextVoiceMode('on')).toBe('alerts');
    expect(nextVoiceMode('off')).toBe('on');
  });
});

describe('day and night', () => {
  it('puts the sun high at noon and low at midnight in Hamburg in June', () => {
    expect(sunElevation(Date.UTC(2026, 5, 21, 10, 0), 53.55, 10)).toBeGreaterThan(55);
    expect(sunElevation(Date.UTC(2026, 5, 21, 22, 0), 53.55, 10)).toBeLessThan(0);
    expect(isNight(Date.UTC(2026, 10, 30, 17, 0), 53.55, 10)).toBe(true);
    expect(isNight(Date.UTC(2026, 10, 30, 11, 0), 53.55, 10)).toBe(false);
  });
});

describe('speed limits', () => {
  it('reads maxspeed values and ignores the rest', () => {
    expect(parseMaxspeed('50')).toBe(50);
    expect(parseMaxspeed('30 km/h')).toBe(30);
    expect(parseMaxspeed('DE:urban')).toBe(50);
    expect(parseMaxspeed('none')).toBeUndefined();
    expect(parseMaxspeed('50 mph')).toBeUndefined();
    expect(parseMaxspeed('30;50')).toBeUndefined();
  });
  it('keeps only ways with a limit and a line', () => {
    const ways = parseWays({ elements: [
      { type: 'way', tags: { maxspeed: '70' }, geometry: [{ lat: 1, lon: 2 }, { lat: 1.1, lon: 2 }] },
      { type: 'way', tags: { highway: 'path' }, geometry: [{ lat: 1, lon: 2 }, { lat: 1.1, lon: 2 }] },
    ] });
    expect(ways).toEqual([{ kmh: 70, line: [[2, 1], [2, 1.1]] }]);
  });
});
