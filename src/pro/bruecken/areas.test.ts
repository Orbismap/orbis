import { describe, expect, it } from 'vitest';
import { AreaSheet } from './areas';
import { palette, Soup, type XY } from './deck';

const roads = { asphalt: '#262a35', mark: '#c3c9d6', foot: '#3b4660', cycle: '#35505a', kerb: '#364058', bridgeKerb: '#56627f' };
const C = palette(roads, true);
const slope = (x: number) => 30 + x * 0.05;
const outline: XY[] = [[1, 1], [41, 1], [41, 13], [1, 13], [1, 1]];
const hole: XY[] = [[10, 5], [20, 5], [20, 9], [10, 9], [10, 5]];

describe('the measured carriageways on the stage', () => {
  it('cover their area once, without the island in it, on the slope of the street', () => {
    const out = new Soup();
    const sheet = new AreaSheet([[outline, hole]], slope);
    sheet.build(out, (x) => slope(x) - 0.12, 0.7, C);
    let top = 0;
    for (let i = 0; i < out.pos.length; i += 9) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = out.pos.slice(i, i + 9) as [number, number, number, number, number, number, number, number, number];
      // the sheet itself: the corners on its height
      if (![[ax, az], [bx, bz], [cx, cz]].every(([x, z]) => Math.abs(z! - slope(x!) - 0.02) < 1e-6)) continue;
      top += Math.abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2;
    }
    expect(top).toBeCloseTo(40 * 12 - 40, 3);
    expect(sheet.has(5, 5)).toBe(true);
    expect(sheet.has(15, 7)).toBe(false);
    expect(sheet.has(50, 5)).toBe(false);
    expect(sheet.z(7, 3)).toBeCloseTo(slope(7) + 0.02, 6);
  });
});
