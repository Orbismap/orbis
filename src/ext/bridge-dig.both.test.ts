// The bridge taken out of the terrain (the elevation model holds the bridges: a ridge up to the deck), solved by `pro/bruecken` and applied by `map/shape-dem`.
import { describe, expect, it } from 'vitest';
import type { BridgeSample } from './types';
import { shapedAt, shapeTile } from '../map/shape-dem';
import { DEM_SIZE } from '../map/terrarium';
import { DEFAULT_PALETTE } from '../pro/bruecken/deck';
import { buildForm } from '../pro/bruecken/forms';
import { buildScene, forgetSolved, localFrame, solveBridges, type GroundAt } from '../pro/bruecken/scene';

// A deck 200 m long along x over a valley, as the elevation model holds it: plateaus at 10 m at both ends, a valley at 0 under the middle, and the deck's own
// ridge (10 m) along the line, 12 m wide (the bridge in the terrain model).
const ORIGIN: [number, number] = [13.4, 52.5];
const { kx } = localFrame(ORIGIN);
const model = (x: number, y: number) => (x < 30 || x > 170 ? 10 : Math.abs(y) <= 6 ? 10 : 0);
const groundAt: GroundAt = () => model;
const sample = (o: Partial<BridgeSample> = {}): BridgeSample => ({
  id: 'b1', group: 'g', line: [ORIGIN, [ORIGIN[0] + 200 / kx, ORIGIN[1]]], kind: 'road', widthM: 8, layer: 1, mid: '', tunnel: false, portals: [false, false], grounded: [true, true],
  joins: [[], []], needs: [], approach: [null, null], area: null, ...o,
});

describe('the bridge taken out of the terrain', () => {
  const scene = () => { forgetSolved(); return buildScene({ items: [sample()], net: null, origin: ORIGIN, pal: DEFAULT_PALETTE }, groundAt, false); };
  const at = (xm: number, ym = 0) => [ORIGIN[0] + xm / kx, ORIGIN[1] + ym / 111_200] as const;
  it('has a dig shape for the deck, first', () => {
    const shapes = scene().shapes.flatMap((g) => g.shapes);
    expect(shapes[0]!.kind).toBe('dig');
  });
  it('lowers the ridge under the deck to the valley, and nothing beside it, nothing at the ends', () => {
    const groups = scene().shapes;
    const [mx, my] = at(100);
    expect(shapedAt(groups, mx, my, 10)).toBeLessThan(0.3);
    // across the deck (half 4 + margin 1 + blend 3): the 12 m wide ridge is dug out where it is under the deck's corridor, the valley beside is not raised
    const [sx, sy] = at(100, 12);
    expect(shapedAt(groups, sx, sy, 0)).toBe(0);
    // lower only
    expect(shapedAt(groups, mx, my, -3)).toBe(-3);
    // the plateau at the ends is the real ground
    const [ex, ey] = at(20);
    expect(shapedAt(groups, ex, ey, 10)).toBeGreaterThan(9);
    const [fx, fy] = at(185);
    expect(shapedAt(groups, fx, fy, 10)).toBeGreaterThan(9);
  });
  it('carves a tile: no ridge left under the deck', () => {
    const groups = scene().shapes;
    const [mx, my] = at(100);
    // a tile of z 14 around the middle, the model's ridge in it
    const z = 14, n = 2 ** z;
    const tx = Math.floor(((mx + 180) / 360) * n), ty = Math.floor(((1 - Math.log(Math.tan((my * Math.PI) / 180) + 1 / Math.cos((my * Math.PI) / 180)) / Math.PI) / 2) * n);
    const h = new Float32Array(DEM_SIZE * DEM_SIZE).fill(0);
    // a ridge of 10 m along the deck's latitude, a few pixels wide
    const rows: number[] = [];
    for (let j = 0; j < DEM_SIZE; j++) {
      const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + (j + 0.5) / DEM_SIZE)) / n))) * (180 / Math.PI);
      if (Math.abs(lat - ORIGIN[1]) * 111_200 < 6) rows.push(j);
    }
    for (const j of rows) for (let i = 0; i < DEM_SIZE; i++) h[j * DEM_SIZE + i] = 10;
    const changed = shapeTile(h, z, tx, ty, groups);
    expect(changed).toBe(true);
    // the pixels of the ridge whose centre lies in the deck's span (x from 40 to 160 m) are lowered
    let high = 0;
    for (const j of rows) for (let i = 0; i < DEM_SIZE; i++) {
      const lng = ((tx + (i + 0.5) / DEM_SIZE) / n) * 360 - 180;
      const x = (lng - ORIGIN[0]) * kx;
      if (x > 40 && x < 160 && h[j * DEM_SIZE + i]! > 0.5) high++;
    }
    expect(high).toBe(0);
  });
  it('leaves no residue of a ridge one pixel wide exactly under the axis (what the axis pixel is lowered to is the bridge-free ground, not the median of the ridge)', () => {
    const groups = scene().shapes;
    const [mx, my] = at(100);
    const z = 17, n = 2 ** z;
    const tx = Math.floor(((mx + 180) / 360) * n), ty = Math.floor(((1 - Math.log(Math.tan((my * Math.PI) / 180) + 1 / Math.cos((my * Math.PI) / 180)) / Math.PI) / 2) * n);
    const lat = (j: number) => Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + (j + 0.5) / DEM_SIZE)) / n))) * (180 / Math.PI);
    // the row whose centre is nearest the axis
    let axis = 0;
    for (let j = 0; j < DEM_SIZE; j++) if (Math.abs(lat(j) - ORIGIN[1]) < Math.abs(lat(axis) - ORIGIN[1])) axis = j;
    const h = new Float32Array(DEM_SIZE * DEM_SIZE).fill(0);
    for (let i = 0; i < DEM_SIZE; i++) h[axis * DEM_SIZE + i] = 10;
    shapeTile(h, z, tx, ty, groups);
    for (let i = 0; i < DEM_SIZE; i++) {
      const x = (((tx + (i + 0.5) / DEM_SIZE) / n) * 360 - 180 - ORIGIN[0]) * kx;
      if (x > 40 && x < 160) expect(h[axis * DEM_SIZE + i]!, `column at ${x.toFixed(0)} m`).toBeLessThan(0.3);
    }
  });
  it('keeps the arch of an arch bridge: the model without the ridge leaves room under the deck', () => {
    forgetSolved();
    const { pieces, stations } = solveBridges([sample({ hints: { structure: 'arch' } })], ORIGIN, groundAt, false);
    const pc = pieces[0]!;
    const mesh = buildForm({ p: pc.p, s: pc.s, z: pc.z, ground: pc.ground, left: pc.left, right: pc.right, wallL: pc.wallL, wallR: pc.wallR, kind: 'road', stations: stations[0]!, structure: 'arch' });
    expect(mesh).not.toBeNull();
  });
});
