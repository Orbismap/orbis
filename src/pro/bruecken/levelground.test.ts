import { describe, expect, it } from 'vitest';
import type { XY } from './deck';
import { evenOut, levelGround, smoothAt } from './levelground';

const fromLocal = ([x, y]: XY): [number, number] => [13.4 + x / 67_700, 52.5 + y / 111_200];
const toLocal = ([lng, lat]: readonly [number, number]): XY => [(lng - 13.4) * 67_700, (lat - 52.5) * 111_200];

describe('the height streets are built at', () => {
  it('keeps a slope as it is', () => {
    const h = levelGround((x, y) => 34 + x * 0.05 - y * 0.02, toLocal, fromLocal);
    for (const [x, y] of [[0, 0], [37.3, -12.1], [-101, 55]] as XY[]) expect(h(x, y)).toBeCloseTo(34 + x * 0.05 - y * 0.02, 2);
  });
  it('takes out bumps a road does not have', () => {
    const h = levelGround((x) => 34 + 0.4 * Math.sin((x / 20) * 2 * Math.PI), toLocal, fromLocal);
    const along = Array.from({ length: 100 }, (_, i) => h(i, 0));
    expect(Math.max(...along) - Math.min(...along)).toBeLessThan(0.2);
  });
  it('is not carried down by a hole right under the road', () => {
    expect(smoothAt((x, y) => (Math.hypot(x, y) < 3 ? 33 : 34), 0, 0)).toBeCloseTo(34, 1);
  });
  it('is not pulled down by a river beside the road', () => {
    expect(smoothAt((_, y) => (y > 8 ? 30 : 34), 0, 0)).toBeCloseTo(34, 5);
  });
});

describe('the heights along the street net', () => {
  const p: XY[] = Array.from({ length: 21 }, (_, i) => [i * 6, 0]);
  const none = p.map(() => false);
  const bend = (z: number[]) => Math.max(...z.slice(1, -1).map((v, i) => Math.abs(z[i]! - 2 * v + z[i + 2]!)));
  it('are evened out, a steady slope stays', () => {
    const bumpy = p.map((_, i) => 34 + (i % 4 < 2 ? 0.3 : -0.3)), slope = p.map(([x]) => 34 + x * 0.04);
    evenOut([{ p, z: bumpy, fixed: none }]);
    expect(bend(bumpy.slice(2, -2))).toBeLessThan(0.08);
    const z = slope.slice();
    evenOut([{ p, z, fixed: none }]);
    z.forEach((v, i) => expect(v).toBeCloseTo(slope[i]!, 6));
  });
  it('are one where streets share a point, and kept where fixed', () => {
    const a = p.map(() => 34), b = [35, 35, 35];
    evenOut([{ p, z: a, fixed: p.map((_, i) => i === 0) }, { p: [[60, 0], [60, 6], [60, 12]], z: b, fixed: [false, false, false] }]);
    expect(a[10]).toBe(b[0]);
    expect(a[0]).toBe(34);
  });
});
