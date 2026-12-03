// Base and Orbis Pro together: the raising math of the stage (`pro/bruecken/shape-eval.ts`, which src/pro may not take from src/map) is the same as the map's (`map/shape-dem.ts`).
import { describe, expect, it } from 'vitest';
import { shapedAt, SHAPE_M_PER_DEG } from '../map/shape-dem';
import { shapedBy } from '../pro/bruecken/shape-eval';
import type { ShapeGroup, TerrainShape } from './types';

const shapes: TerrainShape[] = [
  { kind: 'bed', line: [0, 0, 30, 0, 60, 5], z: [105, 104, 102], half: 4, g: [100, 100, 100] },
  { kind: 'pad', x: 0, y: 0, dx: -1, dy: 0, z: 105, half: 5, len: 6, blend: 14, g: 100 },
  { kind: 'dig', line: [0, 0, 30, 0], z: [90, 90], half: 5 },
  { kind: 'cut', line: [60, 5, 90, 5], z: [95, 96], half: 4 },
  { kind: 'pad', x: 80, y: 20, dx: 0, dy: 1, z: 99, half: 5, len: 6, blend: 14, g: 100 },
];
const group: ShapeGroup = { id: 'b:x', sig: 'x', anchor: [13.4, 52.5], shapes, box: [13, 52, 14, 53] };

describe('the raising math of the stage and of the map', () => {
  it('agrees at places on and around digs, beds, pads and cuttings, raised or lowered', () => {
    const kx = SHAPE_M_PER_DEG * Math.cos((52.5 * Math.PI) / 180);
    let raised = 0, lowered = 0;
    for (let x = -30; x <= 100; x += 3.7) for (let y = -25; y <= 40; y += 3.1) for (const h of [96, 100, 103, 108]) {
      const map = shapedAt([group], 13.4 + x / kx, 52.5 + y / SHAPE_M_PER_DEG, h);
      const mine = shapedBy(shapes, x, y, h);
      if (map > h + 1e-6) raised++;
      if (map < h - 1e-6) lowered++;
      expect(mine, `${x},${y},${h}`).toBeCloseTo(map, 4);
    }
    expect(raised).toBeGreaterThan(50);
    expect(lowered).toBeGreaterThan(50);
  });
});
