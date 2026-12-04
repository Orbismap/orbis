import { describe, expect, it } from 'vitest';
import type { XY } from '../../render/roadgeom';
import { flatSteps, stairwell, upFlight, type Block } from './flights';
import { levelName } from './levels';
import { FLOOR_M, PLATFORM_M, WELL_PARAPET_M } from './measures';
import { flightShape, parseFlight } from './stairs';

const way: XY[] = [[0, 0], [6, 0]];
const flight = (tags: Record<string, string> = {}) => parseFlight({ level: '0;1', incline: 'up', ...tags }, way)!;
const of = (blocks: Block[], tint: string) => blocks.filter((b) => b.tint === tint);
const xs = (b: Block) => b.ring.map((p) => p[0]);
const ys = (b: Block) => b.ring.map((p) => p[1]);

describe('flight going up', () => {
  const f = flight(), shape = flightShape(f);
  const { blocks, handrails } = upFlight(f, shape, FLOOR_M);
  it('puts every tread between two side panels with a handrail on them, and a nosing on its front edge', () => {
    const n = shape.treads.length;
    expect(of(blocks, 'step')).toHaveLength(n);
    expect(of(blocks, 'nose')).toHaveLength(n);
    expect(of(blocks, 'stringer')).toHaveLength(2 * n);
    expect(of(blocks, 'rail')).toHaveLength(2 * n);
    const tread = of(blocks, 'step')[3]!, nose = of(blocks, 'nose')[3]!, [panel] = of(blocks, 'stringer').slice(6);
    // the tread is narrower than the flight, the panels fill the rest
    expect(Math.max(...ys(tread))).toBeLessThan(f.width / 2);
    expect(Math.max(...ys(panel!))).toBeCloseTo(f.width / 2);
    expect(Math.min(...ys(panel!))).toBeCloseTo(Math.max(...ys(tread)));
    expect(panel!.height).toBeGreaterThan(tread.height + 0.7);
    expect(panel!.base).toBeLessThanOrEqual(tread.base);
    // the nosing sits at the lower end and a little above the tread
    expect(Math.min(...xs(nose))).toBeLessThan(Math.min(...xs(tread)));
    expect(Math.max(...xs(nose))).toBeLessThan(Math.max(...xs(tread)));
    expect(nose.height).toBeGreaterThan(tread.height);
  });
  it('runs the smooth handrail above the panels all the way', () => {
    expect(handrails).toHaveLength(2);
    for (const rail of handrails) {
      expect(rail.z).toHaveLength(rail.line.length);
      rail.line.forEach(([x], i) => {
        const under = of(blocks, 'stringer').filter((b) => Math.min(...xs(b)) <= x + 1e-6 && Math.max(...xs(b)) >= x - 1e-6);
        expect(rail.z[i]).toBeGreaterThanOrEqual(Math.min(...under.map((b) => b.height)));
      });
    }
  });
  it('tells escalators and stairs apart, and leaves a flight without handrail open', () => {
    const e = flight({ conveying: 'yes' });
    const tints = new Set(upFlight(e, flightShape(e), 0).blocks.map((b) => b.tint));
    expect([...tints].sort()).toEqual(['balustrade', 'comb', 'escalator', 'rail']);
    const bare = upFlight(flight({ handrail: 'no' }), shape, 0);
    expect(of(bare.blocks, 'rail')).toHaveLength(0);
    expect(bare.handrails).toHaveLength(0);
  });
});

describe('openings', () => {
  const { blocks, middle } = stairwell(way, 2, 0);
  it('frames the sides and the deep end, and leaves the end one enters open', () => {
    const walls = of(blocks, 'parapet');
    expect(walls).toHaveLength(3);
    expect(walls.every((w) => w.height === WELL_PARAPET_M)).toBe(true);
    expect(walls.filter((w) => Math.max(...xs(w)) < 1)).toHaveLength(1);
    expect(walls.some((w) => Math.min(...xs(w)) > 5)).toBe(false);
    expect(middle[0]).toBeCloseTo(3);
  });
  it('lies above the platforms, darkens its treads downwards and points down', () => {
    expect(of(blocks, 'well')[0]!.height).toBeGreaterThan(PLATFORM_M);
    expect(Math.max(...xs(of(blocks, 'down0')[0]!))).toBeLessThan(Math.min(...xs(of(blocks, 'down3')[0]!)));
    const arrows = of(blocks, 'chevron');
    expect(arrows.length).toBeGreaterThan(0);
    const [tip] = arrows[0]!.ring;
    expect(tip![0]).toBe(Math.min(...xs(arrows[0]!)));
  });
  it('shows steps of unknown slope without a direction', () => {
    const flat = flatSteps(way, 2, 0);
    expect(new Set(flat.map((b) => b.tint))).toEqual(new Set(['flat', 'nose', 'stringer']));
    expect(flat.every((b) => b.height > b.base)).toBe(true);
  });
  it('names levels', () => {
    expect([-2, 0, 1, -0.5].map(levelName)).toEqual(['U2', 'EG', '1.', '-0,5']);
  });
});
