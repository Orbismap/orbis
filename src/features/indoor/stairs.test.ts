import { describe, expect, it } from 'vitest';
import type { XY } from '../../render/roadgeom';
import { LEVEL_M, STEP_SLAB_M } from './measures';
import { flightShape, flightView, heightAlong, parseFlight, path, stairWidth, stepCount } from './stairs';

const straight: XY[] = [[0, 0], [8, 0]];
const bent: XY[] = [[0, 0], [6, 0], [6, 6]];
const gentle: XY[] = [[0, 0], [5, 0], [10, 1.5]];

describe('flights', () => {
  it('orients the way uphill and takes the rise from the levels', () => {
    const up = parseFlight({ level: '0;1', incline: 'up' }, straight)!;
    const down = parseFlight({ level: '1;0', incline: 'down' }, straight)!;
    expect(up.line[0]).toEqual([0, 0]);
    expect(down.line[0]).toEqual([8, 0]);
    expect([up.lo, up.hi, up.rise]).toEqual([0, 1, LEVEL_M]);
    expect(parseFlight({ level: '-2;-1.7', incline: 'up' }, straight)!.rise).toBeCloseTo(0.96);
  });
  it('gives no flight without two levels or a slope', () => {
    expect(parseFlight({ level: '0', incline: 'up' }, straight)).toBeNull();
    expect(parseFlight({ level: '0;1' }, straight)).toBeNull();
    expect(parseFlight({ level: '0;1', incline: 'up' }, [[0, 0], [0, 0]])).toBeNull();
  });
  it('trusts a plausible step_count only', () => {
    expect(stepCount(3.2, '18')).toBe(18);
    expect(stepCount(3.2, '3')).toBe(19);
    expect(stepCount(3.2, '90')).toBe(19);
    expect(stepCount(3.2, undefined)).toBe(19);
  });
  it('takes width and escalators from the tags', () => {
    expect(stairWidth({})).toBe(1.5);
    expect(stairWidth({ conveying: 'forward' })).toBe(1);
    expect(stairWidth({ conveying: 'no' })).toBe(1.5);
    expect(stairWidth({ width: '3.2' })).toBe(3.2);
  });
  it('stacks the treads up to the rise with a stepped underside', () => {
    const { treads, profile } = flightShape({ line: straight, width: 1.5, steps: 16, rise: 3.2 });
    expect(treads).toHaveLength(16);
    expect(treads[0]!.top).toBeCloseTo(0.2);
    expect(treads[15]!.top).toBeCloseTo(3.2);
    expect(treads[15]!.base).toBeCloseTo(3.2 - STEP_SLAB_M);
    expect(treads[0]!.base).toBe(0);
    treads.forEach((t, i) => { if (i) expect(t.from).toBeCloseTo(treads[i - 1]!.to); });
    expect(treads[15]!.to).toBeCloseTo(8);
    expect(heightAlong(profile, 4)).toBeCloseTo(1.6);
    expect(heightAlong(profile, 8)).toBeCloseTo(3.2);
  });
  it.each([['a right angle', bent, true], ['a gentle bend', gentle, false]])('leaves no gap at %s', (_, line, landing) => {
    const shape = flightShape({ line, width: 2, steps: 18, rise: 3.2 });
    const p = path(line, 2);
    expect(shape.treads.some((t) => t.landing)).toBe(landing);
    expect(shape.treads.filter((t) => !t.landing)).toHaveLength(18);
    expect(shape.treads[0]!.from).toBe(0);
    expect(shape.treads.at(-1)!.to).toBeCloseTo(p.length);
    expect(shape.treads.at(-1)!.top).toBeCloseTo(3.2);
    for (let i = 1; i < shape.treads.length; i++) {
      const a = shape.treads[i - 1]!, b = shape.treads[i]!;
      expect(b.from).toBeCloseTo(a.to);
      expect(b.top).toBeGreaterThanOrEqual(a.top - 1e-9);
      // neighbouring polygons share their edge across the way: both corners
      const before = p.strip(a.from, a.to, 1, -1), after = p.strip(b.from, b.to, 1, -1);
      for (const corner of [p.point(a.to, 1), p.point(a.to, -1)]) {
        for (const ring of [before, after]) expect(Math.min(...ring.map((q) => Math.hypot(q[0] - corner[0], q[1] - corner[1])))).toBeLessThan(1e-6);
      }
    }
  });
  it('turns the cross section round a bend without a jump', () => {
    const p = path(bent, 2);
    let last = p.point(0, 1);
    for (let s = 0.01; s <= p.length; s += 0.01) {
      const q = p.point(s, 1);
      expect(Math.hypot(q[0] - last[0], q[1] - last[1])).toBeLessThan(0.05);
      last = q;
    }
    // the inner corner of the bend
    expect(p.point(6, 1)[0]).toBeCloseTo(5);
    expect(p.point(6, 1)[1]).toBeCloseTo(1);
  });
});

describe('shown level', () => {
  const view = (lo: number, hi: number, shown: number) => flightView({ lo, hi }, shown);
  it('raises the flights that start on the shown level', () => {
    expect(view(0, 1, 0)).toBe('up');
    expect(view(-2, -1, -2)).toBe('up');
    expect(view(0, 0.5, 0)).toBe('up');
    expect(view(0.5, 1, 0)).toBe('up');
    expect(view(-0.5, 0, -1)).toBe('up');
  });
  it('draws flights from below flat', () => {
    expect(view(-1, 0, 0)).toBe('down');
    expect(view(-0.5, 0, 0)).toBe('down');
    expect(view(-1, -0.5, 0)).toBe('down');
    expect(view(-1, 1, 0)).toBe('down');
  });
  it('leaves the others out', () => {
    expect(view(1, 2, 0)).toBeNull();
    expect(view(-2, -1, 0)).toBeNull();
    expect(view(-2, -1.7, 0)).toBeNull();
  });
});
