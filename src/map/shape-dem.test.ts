import { describe, expect, it } from 'vitest';
import type { AreaShape, ShapeGroup, TerrainShape } from '../ext/types';
import { BED_SHOULDER_M, CUT_SIDE_M, PAD_UNDER_M, SHAPE_M_PER_DEG, shapedAt, shapeTile, tileBox } from './shape-dem';
import { DEM_SIZE } from './terrarium';

const ANCHOR: [number, number] = [13.4, 52.5];
const KX = SHAPE_M_PER_DEG * Math.cos((ANCHOR[1] * Math.PI) / 180);
const N = DEM_SIZE;

/** a group with a box that covers everything around the anchor */
const group = (id: string, shapes: TerrainShape[], anchor: [number, number] = ANCHOR): ShapeGroup => ({ id, sig: id, anchor, shapes, box: [anchor[0] - 0.01, anchor[1] - 0.01, anchor[0] + 0.01, anchor[1] + 0.01] });

/** the tile of zoom z that holds a place, and the pixel in it */
function tileOf(lng: number, lat: number, z: number) {
  const n = 2 ** z;
  const fx = ((lng + 180) / 360) * n, fy = (0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)) * n;
  const x = Math.floor(fx), y = Math.floor(fy);
  return { z, x, y, i: Math.floor((fx - x) * N), j: Math.floor((fy - y) * N) };
}
/** the place of a pixel's centre, by the slippy-map formulas (written out again, not taken from shape-dem) */
function placeOf(z: number, x: number, y: number, i: number, j: number): [number, number] {
  const n = 2 ** z;
  const lng = ((x + (i + 0.5) / N) / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + (j + 0.5) / N)) / n))) * 180) / Math.PI;
  return [lng, lat];
}
/** the pixel of the z15 tile at the anchor that is nearest to the local place (x east, y north, metres) */
function grid(z = 15, value = 20) {
  const t = tileOf(ANCHOR[0], ANCHOR[1], z);
  return { ...t, h: new Float32Array(N * N).fill(value) };
}
function pixelAt(t: { z: number; x: number; y: number }, mx: number, my: number): number {
  const q = tileOf(ANCHOR[0] + mx / KX, ANCHOR[1] + my / SHAPE_M_PER_DEG, t.z);
  expect([q.x, q.y]).toEqual([t.x, t.y]);
  return q.j * N + q.i;
}

describe('road bed', () => {
  const bed: TerrainShape = { kind: 'bed', line: [0, 0, 60, 0], z: [25, 25], half: 3 };
  it('only raises: no pixel is lower, the road and a shoulder are at the road, further out nothing changes', () => {
    const t = grid();
    // a rough ground: 15 to 30 m
    for (let k = 0; k < t.h.length; k++) t.h[k] = 22.5 + 7.5 * Math.sin(k * 0.013) * Math.cos(k * 0.0007);
    const before = t.h.slice();
    expect(shapeTile(t.h, t.z, t.x, t.y, [group('a', [bed])])).toBe(true);
    let raised = 0;
    let lower = 0;
    for (let k = 0; k < t.h.length; k++) { if (t.h[k]! < before[k]!) lower++; if (t.h[k]! > before[k]!) raised++; }
    expect(lower).toBe(0);
    expect(raised).toBeGreaterThan(50);
    // on the road line the ground is at least the road's height (to the pixel's own place)
    for (const mx of [10, 30, 50]) expect(t.h[pixelAt(t, mx, 0)]).toBeGreaterThanOrEqual(25 - 0.2);
    // far from the road (beyond its width and shoulder) the pixels are what they were
    const far = pixelAt(t, 30, 3 + BED_SHOULDER_M + 3);
    expect(t.h[far]).toBe(before[far]);
  });
  it('the shoulder falls away by the embankment slope', () => {
    const t = grid(15, 10);
    shapeTile(t.h, t.z, t.x, t.y, [group('a', [bed])]);
    const k = pixelAt(t, 30, 5);
    const [, lat] = placeOf(t.z, t.x, t.y, k % N, Math.floor(k / N));
    const y = (lat - ANCHOR[1]) * SHAPE_M_PER_DEG;
    expect(t.h[pixelAt(t, 30, 5)]).toBeCloseTo(25 - (y - 3) * 0.5, 1);
    expect(t.h[pixelAt(t, 30, 0)]).toBeCloseTo(25, 2);
  });
  it('does nothing where the ground is higher than the road', () => {
    const t = grid(15, 40);
    expect(shapeTile(t.h, t.z, t.x, t.y, [group('a', [bed])])).toBe(false);
    expect(t.h.every((v) => v === 40)).toBe(true);
  });
});

describe('pad at a bridge end', () => {
  // the deck ends at the anchor and runs to the west; the pad reaches 6 m east
  const pad = (z: number): TerrainShape => ({ kind: 'pad', x: 0, y: 0, dx: 1, dy: 0, z, half: 4, len: 6, blend: 10 });
  for (const [name, ground, z] of [['fills', 20, 24.5], ['cuts', 30, 24.5]] as const) {
    it(`${name} the ground to the abutment's height on the pad`, () => {
      const t = grid(15, ground);
      shapeTile(t.h, t.z, t.x, t.y, [group('a', [pad(z)])]);
      for (const [mx, my] of [[1, 0], [3, 2], [5, -3]] as const) expect(t.h[pixelAt(t, mx, my)]).toBeCloseTo(z, 2);
    });
  }
  it('blends into the surroundings and leaves the ground under the deck alone', () => {
    const t = grid(15, 20);
    shapeTile(t.h, t.z, t.x, t.y, [group('a', [pad(26)])]);
    const mid = t.h[pixelAt(t, 6 + 5, 0)]!;
    expect(mid).toBeGreaterThan(20.05);
    expect(mid).toBeLessThan(25.95);
    // beyond the blend
    expect(t.h[pixelAt(t, 6 + 11, 0)]).toBe(20);
    expect(t.h[pixelAt(t, 3, 4 + 11)]).toBe(20);
    // under the deck (behind the end) it has faded out within a couple of metres
    expect(t.h[pixelAt(t, -PAD_UNDER_M - 0.7, 0)]).toBe(20);
    expect(t.h[pixelAt(t, -8, 0)]).toBe(20);
  });
});

describe('tunnel cut', () => {
  // the portal at the anchor, the road leads east and stays at 20 m; the ground lies at 30 m
  const cut: TerrainShape = { kind: 'cut', line: [0, 0, 20, 0, 40, 0, 60, 0], z: [20, 20, 20, 20], half: 4 };
  it('lowers the ground to the road in the cutting and only there', () => {
    const t = grid(15, 30);
    const before = t.h.slice();
    shapeTile(t.h, t.z, t.x, t.y, [group('a', [cut])]);
    for (const mx of [3, 20, 45]) expect(t.h[pixelAt(t, mx, 0)]).toBeCloseTo(20, 2);
    let higher = 0;
    for (let k = 0; k < t.h.length; k++) if (t.h[k]! > before[k]!) higher++;
    expect(higher).toBe(0);
    // behind the portal the ground over the bore stays
    expect(t.h[pixelAt(t, -3, 0)]).toBe(30);
    expect(t.h[pixelAt(t, -10, 0)]).toBe(30);
    // the sides rise by the slope until they meet the ground; far out nothing changes
    // steep sides: a retaining wall stands there
    const side = t.h[pixelAt(t, 30, 4 + 1)]!;
    expect(side).toBeGreaterThan(20.5);
    expect(side).toBeLessThan(30);
    expect(t.h[pixelAt(t, 30, 4 + CUT_SIDE_M + 3)]).toBe(30);
    // beyond the end of the line the cutting closes
    expect(t.h[pixelAt(t, 60 + 4 + CUT_SIDE_M + 3, 0)]).toBe(30);
  });
  it('never raises ground that lies lower than the road', () => {
    const t = grid(15, 12);
    expect(shapeTile(t.h, t.z, t.x, t.y, [group('a', [cut])])).toBe(false);
  });
});

describe('end of steps', () => {
  it('meets the solved height there, after the pads', () => {
    const t = grid(15, 20);
    const stairs: TerrainShape = { kind: 'stairs', x: 0, y: 0, dx: 0, dy: 1, z: 21.5, half: 2, len: 3, blend: 5 };
    const pad: TerrainShape = { kind: 'pad', x: 0, y: 0, dx: 0, dy: 1, z: 30, half: 8, len: 8, blend: 10 };
    shapeTile(t.h, t.z, t.x, t.y, [group('a', [stairs]), group('b', [pad])]);
    // the pad made it 30, the landing (later) makes it the steps' height at its own place
    expect(t.h[pixelAt(t, 0, 1.5)]).toBeCloseTo(21.5, 2);
    expect(t.h[pixelAt(t, 0, 0.5)]).toBeCloseTo(21.5, 2);
  });
  it('on its own it levels a landing and blends out', () => {
    const t = grid(15, 20);
    shapeTile(t.h, t.z, t.x, t.y, [group('a', [{ kind: 'stairs', x: 0, y: 0, dx: 0, dy: 1, z: 21.5, half: 2, len: 3, blend: 5 }])]);
    expect(t.h[pixelAt(t, 0, 1.5)]).toBeCloseTo(21.5, 2);
    expect(t.h[pixelAt(t, 0, 3 + 6)]).toBe(20);
    expect(t.h[pixelAt(t, 0, 3 + 2.5)]).toBeGreaterThan(20.1);
  });
});

describe('by position, not by pixel', () => {
  const shapes: TerrainShape[] = [
    { kind: 'bed', line: [-40, -10, 0, 0, 40, 5], z: [24, 25, 26.5], half: 3 },
    { kind: 'pad', x: 40, y: 5, dx: 0.9, dy: 0.436, z: 26.5, half: 4, len: 6, blend: 10 },
    { kind: 'cut', line: [-40, -10, -60, -20, -80, -26], z: [18, 18.5, 19], half: 4 },
    { kind: 'stairs', x: 0, y: 30, dx: 0, dy: 1, z: 21, half: 2, len: 3, blend: 5 },
  ];
  const groups = [group('g', shapes)];
  /** the height the shaped tile has at a pixel, against the point function at its centre */
  function agrees(z: number, x: number, y: number) {
    const h = new Float32Array(N * N);
    // a tilted ground, so that a wrong place would show: raw is a function of the position too
    const raw = (lng: number, lat: number) => 20 + (lng - ANCHOR[0]) * 4000 + (lat - ANCHOR[1]) * 3000;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const [lng, lat] = placeOf(z, x, y, i, j); h[j * N + i] = raw(lng, lat); }
    shapeTile(h, z, x, y, groups);
    let worst = 0, changed = 0;
    for (let j = 0; j < N; j += 3) {
      for (let i = 0; i < N; i += 3) {
        const [lng, lat] = placeOf(z, x, y, i, j);
        const r = raw(lng, lat);
        const want = shapedAt(groups, lng, lat, new Float32Array([r])[0]!);
        worst = Math.max(worst, Math.abs(h[j * N + i]! - want));
        if (want !== r) changed++;
      }
    }
    return { worst, changed };
  }
  it('every pixel is shaped as the point function says, at z14, z15 and z16', () => {
    for (const z of [14, 15, 16]) {
      const { x, y } = tileOf(ANCHOR[0], ANCHOR[1], z);
      const r = agrees(z, x, y);
      expect(r.changed, `z${z}`).toBeGreaterThan(20);
      expect(r.worst, `z${z}`).toBeLessThan(1e-3);
    }
  });
  it('neighbouring tiles agree at their seam, and at any zoom the same place is shaped the same', () => {
    // a ground that is level, so that what the shapes make is all that differs
    const flat = (z: number, x: number, y: number) => { const h = new Float32Array(N * N).fill(20); shapeTile(h, z, x, y, groups); return h; };
    const { x, y } = tileOf(ANCHOR[0], ANCHOR[1], 15);
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
      const a = flat(15, x, y), b = flat(15, x + dx, y + dy);
      // the pixel rows/columns at the shared edge: the same function, a pixel apart; compared through the point function at their own centres
      const edge = dx !== 0 ? Array.from({ length: N }, (_, k) => [dx > 0 ? N - 1 : 0, k, dx > 0 ? 0 : N - 1, k]) : Array.from({ length: N }, (_, k) => [k, dy > 0 ? N - 1 : 0, k, dy > 0 ? 0 : N - 1]);
      for (const [ai, aj, bi, bj] of edge as number[][]) {
        const [la, ba] = placeOf(15, x, y, ai!, aj!), [lb, bb] = placeOf(15, x + dx, y + dy, bi!, bj!);
        expect(Math.abs(a[aj! * N + ai!]! - shapedAt(groups, la, ba, 20))).toBeLessThan(1e-3);
        expect(Math.abs(b[bj! * N + bi!]! - shapedAt(groups, lb, bb, 20))).toBeLessThan(1e-3);
      }
    }
    // z14 against z15: the same place (a z15 pixel's centre inside a z14 pixel) lies within a z14 pixel of the shaping's slope
    const p14 = tileOf(ANCHOR[0], ANCHOR[1], 14), p15 = tileOf(ANCHOR[0], ANCHOR[1], 15);
    const a = flat(14, p14.x, p14.y), b = flat(15, p15.x, p15.y);
    const metresPerPx14 = (40075016 * Math.cos((ANCHOR[1] * Math.PI) / 180)) / (2 ** 14 * N);
    let worst = 0;
    for (let j = 0; j < N; j += 5) {
      for (let i = 0; i < N; i += 5) {
        const [lng, lat] = placeOf(15, p15.x, p15.y, i, j);
        const q = tileOf(lng, lat, 14);
        if (q.x !== p14.x || q.y !== p14.y) continue;
        worst = Math.max(worst, Math.abs(b[j * N + i]! - a[q.j * N + q.i]!));
      }
    }
    // the steepest of the shapes (a pad's edge, a cutting's side) changes a few metres over its blend: one coarse pixel's worth at most
    expect(worst).toBeLessThan(metresPerPx14 * 1.0);
  });
  it('is the same whatever order the groups come in', () => {
    const a = group('a', [{ kind: 'pad', x: 5, y: 5, dx: 1, dy: 0, z: 22, half: 3, len: 6, blend: 10 }]);
    const b = group('b', [{ kind: 'pad', x: 8, y: 6, dx: 0, dy: 1, z: 27, half: 3, len: 6, blend: 10 }]);
    const c = group('c', [{ kind: 'bed', line: [-20, 0, 30, 4], z: [23, 24], half: 3 }]);
    const t = tileOf(ANCHOR[0], ANCHOR[1], 15);
    const run = (list: ShapeGroup[]) => { const h = new Float32Array(N * N).fill(20); shapeTile(h, t.z, t.x, t.y, list); return Buffer.from(h.buffer); };
    const ref = run([a, b, c]);
    for (const order of [[b, a, c], [c, b, a], [c, a, b], [a, c, b]]) expect(run(order).equals(ref)).toBe(true);
  });
});

describe('tiles and boxes', () => {
  it('a tile far from every shape is not touched', () => {
    const h = new Float32Array(N * N).fill(5);
    expect(shapeTile(h, 15, 100, 100, [group('a', [{ kind: 'bed', line: [0, 0, 10, 0], z: [30, 30], half: 3 }])])).toBe(false);
    expect(h.every((v) => v === 5)).toBe(true);
  });
  it('tileBox is the tile', () => {
    const [w, s, e, n] = tileBox(0, 0, 0);
    expect([w, e]).toEqual([-180, 180]);
    expect(n).toBeCloseTo(85.0511, 3);
    expect(s).toBeCloseTo(-85.0511, 3);
  });
});

describe('level area', () => {
  const square: AreaShape = { rings: [[0, 0, 100, 0, 100, 100, 0, 100], [40, 40, 60, 40, 60, 60, 40, 60]], z: 30, blend: 10 };
  const level = (): ShapeGroup => ({ ...group('v', []), areas: [square] });
  const at = (x: number, y: number, h: number) => shapedAt([level()], ANCHOR[0] + x / (111_200 * Math.cos((ANCHOR[1] * Math.PI) / 180)), ANCHOR[1] + y / 111_200, h);
  it('levels inside, leaves a hole as it is beyond the blend, and fades outside', () => {
    expect(at(20, 20, 22)).toBe(30);
    expect(at(20, 20, 41)).toBe(30);
    expect(at(104, 50, 22)).toBeCloseTo(28);
    expect(at(104, 50, 41)).toBeCloseTo(30 + 4 / 1.5);
    expect(at(115, 50, 22)).toBe(22);
  });
  it('shapes a tile as it shapes single places', () => {
    const t = grid(17, 22);
    expect(shapeTile(t.h, t.z, t.x, t.y, [level()])).toBe(true);
    expect(t.h.reduce((a, b) => Math.max(a, b))).toBe(30);
    expect(t.h.reduce((a, b) => Math.min(a, b))).toBeGreaterThanOrEqual(22);
  });
});
