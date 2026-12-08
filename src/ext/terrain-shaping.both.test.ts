// Base and Orbis Pro together (hence `.both.test.ts`: the one kind of file outside src/pro that may import from it, see ext.test.ts): the terrain shaped by what the solver makes of the Liebknechtbrücke (fixtures: Berlin-Mitte, its elevation tiles and the pieces the base publishes there),
// and by a tunnel and a flight of steps on a hillside made up for it. The ground the solver reads is the RAW elevation (the fixture tiles); the tile that
// is shaped here is built from the same raw heights, as the map's tile is from the server's.
import { beforeAll, describe, expect, it } from 'vitest';
import type { BridgeSample, RoadNetSample, ShapeGroup } from './types';
import { shapedAt, shapeTile, SHAPE_M_PER_DEG } from '../map/shape-dem';
import { DEM_SIZE } from '../map/terrarium';
import { DEFAULT_PALETTE } from '../pro/bruecken/deck';
import { buildScene, forgetSolved, M_PER_DEG, type GroundAt } from '../pro/bruecken/scene';
import { fixtureGround, liebknechtSamples, liebknechtScene, LIEBKNECHT } from '../pro/bruecken/testkit';

const N = DEM_SIZE;
let groundAt: GroundAt;
let samples: BridgeSample[];
beforeAll(async () => { groundAt = await fixtureGround(); samples = liebknechtSamples(); forgetSolved(); });

const shuffled = <T>(list: readonly T[], seed: number) => { const a = list.slice(); let s = seed; for (let i = a.length - 1; i > 0; i--) { s = (s * 1103515245 + 12345) & 0x7fffffff; const j = s % (i + 1); [a[i], a[j]] = [a[j]!, a[i]!]; } return a; };

/** the tile of zoom z that holds the place */
function tileAt(lng: number, lat: number, z: number) {
  const n = 2 ** z;
  const fx = ((lng + 180) / 360) * n, fy = (0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)) * n;
  return { z, x: Math.floor(fx), y: Math.floor(fy), i: Math.floor((fx - Math.floor(fx)) * N), j: Math.floor((fy - Math.floor(fy)) * N) };
}
const placeOf = (z: number, x: number, y: number, i: number, j: number): [number, number] => {
  const n = 2 ** z;
  return [((x + (i + 0.5) / N) / n) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + (j + 0.5) / N)) / n))) * 180) / Math.PI];
};
/** a raw elevation tile: the ground (as the solver reads it, in the metres around `origin`) at every pixel's centre */
function rawTile(z: number, x: number, y: number, ground: (x: number, y: number) => number, origin: readonly [number, number]) {
  const kx = M_PER_DEG * Math.cos((origin[1] * Math.PI) / 180);
  const h = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const [lng, lat] = placeOf(z, x, y, i, j); h[j * N + i] = ground((lng - origin[0]) * kx, (lat - origin[1]) * M_PER_DEG); }
  return h;
}
const only = (groups: readonly ShapeGroup[], kinds: readonly string[]): ShapeGroup[] => groups.map((g) => ({ ...g, shapes: g.shapes.filter((s) => kinds.includes(s.kind)) }));
const stat = (a: Float32Array, b: Float32Array) => {
  let up = 0, down = 0, changed = 0;
  for (let k = 0; k < a.length; k++) { const d = b[k]! - a[k]!; if (d !== 0) changed++; up = Math.max(up, d); down = Math.max(down, -d); }
  return { up, down, changed };
};

it('the shapes\' frame is the solver\'s (metres per degree)', () => { expect(SHAPE_M_PER_DEG).toBe(M_PER_DEG); });

describe('the Liebknechtbrücke shapes the terrain', () => {
  let groups: ShapeGroup[];
  beforeAll(() => { forgetSolved(); groups = liebknechtScene(samples, groundAt).shapes; });

  it('makes the shapes of its group: pads at the grounded ends, beds along the ramps', () => {
    expect(groups).toHaveLength(1);
    const kinds = groups[0]!.shapes.map((s) => s.kind);
    expect(kinds.filter((k) => k === 'pad').length).toBeGreaterThanOrEqual(4);
    expect(kinds.filter((k) => k === 'bed').length).toBeGreaterThanOrEqual(2);
    expect(kinds).not.toContain('cut');
    expect(groups[0]!.id.startsWith('b:')).toBe(true);
  });

  it('are the same whatever order the pieces come in and wherever the build\'s origin is', () => {
    const ref = groups[0]!;
    for (const [list, origin] of [[shuffled(samples, 1), LIEBKNECHT], [samples.slice().reverse(), LIEBKNECHT], [samples, [LIEBKNECHT[0] + 0.009, LIEBKNECHT[1] + 0.006] as [number, number]], [shuffled(samples, 7), [LIEBKNECHT[0] - 0.03, LIEBKNECHT[1] + 0.02] as [number, number]]] as const) {
      forgetSolved();
      const g = liebknechtScene(list, groundAt, origin as [number, number]).shapes;
      expect(g).toHaveLength(1);
      expect(g[0]!.id).toBe(ref.id);
      expect(g[0]!.anchor).toEqual(ref.anchor);
      expect(g[0]!.shapes).toHaveLength(ref.shapes.length);
      // to a centimetre (a build 2 km away measures in a frame that is a hundredth of a percent off)
      const heights = (s: ShapeGroup['shapes'][number]) => ('z' in s ? (Array.isArray(s.z) ? s.z : [s.z]) : []);
      g[0]!.shapes.forEach((s, k) => {
        expect(s.kind).toBe(ref.shapes[k]!.kind);
        heights(s).forEach((v, i) => expect(Math.abs(v - heights(ref.shapes[k]!)[i]!)).toBeLessThan(0.025));
      });
    }
  });

  it('shaped tiles are identical for groups that arrive in any order (z15 and z16)', () => {
    forgetSolved();
    const a = liebknechtScene(samples, groundAt).shapes;
    forgetSolved();
    const b = liebknechtScene(shuffled(samples, 3), groundAt, [LIEBKNECHT[0] + 0.004, LIEBKNECHT[1] - 0.003]).shapes;
    for (const z of [15, 16]) {
      const t = tileAt(LIEBKNECHT[0], LIEBKNECHT[1], z);
      const raw = rawTile(z, t.x, t.y, groundAt(LIEBKNECHT), LIEBKNECHT);
      const [ha, hb] = [raw.slice(), raw.slice()];
      shapeTile(ha, z, t.x, t.y, a);
      shapeTile(hb, z, t.x, t.y, [...b].reverse());
      let worst = 0;
      for (let k = 0; k < ha.length; k++) worst = Math.max(worst, Math.abs(ha[k]! - hb[k]!));
      // the encoding is 1/256 m; the two builds differ by the centimetres the shapes are rounded to
      expect(worst, `z${z}`).toBeLessThan(0.03);
    }
  });

  it('beds only raise, pads level to the abutment height, numbers at the bridge', () => {
    const z = 16;
    const t = tileAt(LIEBKNECHT[0], LIEBKNECHT[1], z);
    const raw = rawTile(z, t.x, t.y, groundAt(LIEBKNECHT), LIEBKNECHT);
    const beds = raw.slice();
    shapeTile(beds, z, t.x, t.y, only(groups, ['bed']));
    const sb = stat(raw, beds);
    expect(sb.down).toBe(0);
    expect(sb.up).toBeGreaterThan(0.02);
    const pads = raw.slice();
    shapeTile(pads, z, t.x, t.y, only(groups, ['pad']));
    const sp = stat(raw, pads);
    expect(sp.changed).toBeGreaterThan(100);
    const all = raw.slice();
    shapeTile(all, z, t.x, t.y, groups);
    const sa = stat(raw, all);
    // most ends of the Liebknechtbrücke stand within a metre of the bank; one footway (its deck end 4 m over the ground, with a ramp down to the quay) fills by several metres
    console.log(`Liebknechtbrücke z16: beds up ${sb.up.toFixed(2)} m, pads up ${sp.up.toFixed(2)} m / down ${sp.down.toFixed(2)} m, all up ${sa.up.toFixed(2)} m / down ${sa.down.toFixed(2)} m, pixels changed ${sa.changed}`);
    expect(sa.up).toBeLessThan(12);
    expect(sa.down).toBeLessThan(6);
  });

  it('every pad is levelled to its abutment on the tile, on its own (cut or fill, where the ground is within reach of what the solver read)', () => {
    const z = 16;
    const t = tileAt(LIEBKNECHT[0], LIEBKNECHT[1], z);
    const raw = rawTile(z, t.x, t.y, groundAt(LIEBKNECHT), LIEBKNECHT);
    const g = groups[0]!;
    const kx = SHAPE_M_PER_DEG * Math.cos((g.anchor[1] * Math.PI) / 180);
    let levelled = 0, left = 0;
    for (const s of g.shapes) {
      if (s.kind !== 'pad') continue;
      const q = tileAt(g.anchor[0] + (s.x + s.dx * s.len * 0.5) / kx, g.anchor[1] + (s.y + s.dy * s.len * 0.5) / SHAPE_M_PER_DEG, z);
      const h = raw.slice();
      shapeTile(h, z, t.x, t.y, [{ ...g, shapes: [s] }]);
      const k = q.j * N + q.i;
      if (Math.abs(h[k]! - s.z) < 0.02) levelled++;
      else { left++; expect(h[k]).toBe(raw[k]); }
    }
    console.log(`pads levelled to the abutment: ${levelled}, left because the ground there is far off what the solver read: ${left}`);
    expect(levelled).toBeGreaterThanOrEqual(10);
  });

  it('a pad on its own makes a place on it its height (shapedAt of its middle)', () => {
    const g = groups[0]!;
    const kx = SHAPE_M_PER_DEG * Math.cos((g.anchor[1] * Math.PI) / 180);
    for (const s of g.shapes) {
      if (s.kind !== 'pad') continue;
      const lng = g.anchor[0] + (s.x + s.dx * s.len * 0.5) / kx, lat = g.anchor[1] + (s.y + s.dy * s.len * 0.5) / SHAPE_M_PER_DEG;
      // alone, a pad makes a place on it its height whatever the ground was (cut or fill, within a metre or two of what the solver read at the end)
      for (const raw of [s.z - 1.5, s.z + 1.5]) expect(shapedAt([{ ...g, shapes: [s] }], lng, lat, raw)).toBeCloseTo(s.z, 6);
    }
  });

  it('costs the main thread little: a tile shaped in a few milliseconds (bench)', () => {
    for (const z of [14, 15, 16]) {
      const t = tileAt(LIEBKNECHT[0], LIEBKNECHT[1], z);
      const raw = rawTile(z, t.x, t.y, groundAt(LIEBKNECHT), LIEBKNECHT);
      const h = new Float32Array(raw.length);
      const runs = 20;
      let best = Infinity, total = 0;
      for (let r = 0; r < runs; r++) {
        h.set(raw);
        const t0 = performance.now();
        shapeTile(h, z, t.x, t.y, groups);
        const ms = performance.now() - t0;
        total += ms; best = Math.min(best, ms);
      }
      console.log(`shapeTile z${z} (Liebknechtbrücke, ${groups[0]!.shapes.length} shapes): mean ${(total / runs).toFixed(2)} ms, best ${best.toFixed(2)} ms`);
      expect(total / runs).toBeLessThan(40);
    }
  });
});

/** a hillside made up for the tests: the ground (m, in the metres around the origin) */
const hill = (f: (x: number, y: number) => number): GroundAt => () => f;
const sample = (patch: Partial<BridgeSample>): BridgeSample => ({
  id: 'x', group: 'x', line: [], kind: 'road', widthM: 7, layer: -1, mid: '', tunnel: false, portals: [false, false], grounded: [false, false], joins: [[], []], needs: [], approach: [null, null], area: null, ...patch,
});
const at = (origin: readonly [number, number], x: number, y: number): [number, number] => [origin[0] + x / (M_PER_DEG * Math.cos((origin[1] * Math.PI) / 180)), origin[1] + y / M_PER_DEG];

describe('a tunnel portal on a hillside', () => {
  const O = LIEBKNECHT;
  // the tunnel runs east from the portal at the origin into the hill; to the west the ground comes down from 36 m at the portal to 30 m, 20 m out
  const ground = (x: number) => (x >= 0 ? 36 : Math.max(30, 36 + x * 0.3));
  const tunnel = sample({ id: 't', group: 't', line: [at(O, 0, 0), at(O, 100, 0), at(O, 200, 0)], tunnel: true, portals: [true, true], widthM: 7 });
  let cuts: ShapeGroup[];
  beforeAll(() => { cuts = buildScene({ items: [tunnel], net: null, origin: O, pal: DEFAULT_PALETTE }, hill((x) => ground(x)), false).shapes; });

  it('makes a cut at each portal', () => {
    expect(cuts).toHaveLength(2);
    expect(cuts.every((c) => c.id.startsWith('t:') && c.shapes.length === 1 && c.shapes[0]!.kind === 'cut')).toBe(true);
  });
  it('lowers the ground in the approach cutting, never raises it, and leaves the ground over the bore', () => {
    const z = 16;
    const t = tileAt(O[0], O[1], z);
    const raw = rawTile(z, t.x, t.y, (x) => ground(x), O);
    const h = raw.slice();
    expect(shapeTile(h, z, t.x, t.y, cuts)).toBe(true);
    const s = stat(raw, h);
    console.log(`tunnel portal z16: lowered by up to ${s.down.toFixed(2)} m, raised by ${s.up.toFixed(2)} m`);
    expect(s.up).toBe(0);
    expect(s.down).toBeGreaterThan(3);
    expect(s.down).toBeLessThan(7);
    const k = (mx: number, my: number) => { const q = tileAt(...at(O, mx, my), z); return q.j * N + q.i; };
    // before the portal the cutting's floor is the road's level (about 30.6 m: the ground 6 to 18 m out)
    expect(h[k(-3, 0)]).toBeLessThan(raw[k(-3, 0)]! - 1);
    expect(h[k(-3, 0)]).toBeGreaterThan(29.9);
    expect(h[k(-3, 0)]).toBeLessThan(31.2);
    // inside the hill, over the bore (east of the portal), nothing changed
    expect(h[k(5, 0)]).toBe(raw[k(5, 0)]);
    expect(h[k(50, 0)]).toBe(raw[k(50, 0)]);
    // the far side of the cutting's reach and the ground beside the portal
    expect(h[k(-3, 40)]).toBe(raw[k(-3, 40)]);
    expect(h[k(-90, 0)]).toBe(raw[k(-90, 0)]);
  });
});

describe('two flights joined by a short way', () => {
  const O = LIEBKNECHT;
  const ground = (_x: number, y: number) => 30 + Math.max(0, y) * 0.2;
  const way = (a: number, b: number, cls: string): RoadNetSample['roads'][number] => ({ line: [at(O, 0, a), at(O, 0, b)], cls, width: 1.8, mid: '', level: 0, path: true, bridge: false });
  const net: RoadNetSample = { id: 'n', roads: [way(0, 10, 'steps'), way(10, 17, 'foot'), way(17, 27, 'steps')], marks: [], arrows: [], zebras: [] };

  it('make no level landing on that way, only at their outer ends', () => {
    const groups = buildScene({ items: [], net, origin: O, pal: DEFAULT_PALETTE }, hill(ground), false).shapes;
    expect(groups.flatMap((g) => g.shapes).filter((s) => s.kind === 'stairs')).toHaveLength(2);
  });
});

describe('the ends of a flight of steps', () => {
  const O = LIEBKNECHT;
  // a hillside that climbs 6 m over the 20 m of the steps, then runs level
  const ground = (_x: number, y: number) => 30 + Math.min(6, Math.max(0, y * 0.3));
  const steps: RoadNetSample['roads'][number] = { line: [at(O, 0, 0), at(O, 0, 20)], cls: 'steps', width: 2.4, mid: '', level: 0, path: true, bridge: false };
  const net: RoadNetSample = { id: 'n', roads: [steps], marks: [], arrows: [], zebras: [] };
  let groups: ShapeGroup[];
  beforeAll(() => { groups = buildScene({ items: [], net, origin: O, pal: DEFAULT_PALETTE }, hill(ground), false).shapes; });

  it('levels a landing at each end to the height the steps meet the ground at', () => {
    expect(groups).toHaveLength(1);
    expect(groups[0]!.id.startsWith('s:')).toBe(true);
    expect(groups[0]!.shapes.filter((s) => s.kind === 'stairs')).toHaveLength(2);
    // along the flight the terrain is only lowered
    expect(groups[0]!.shapes.every((s) => s.kind === 'stairs' || (s.kind === 'dig' && s.late))).toBe(true);
    const z = 16;
    const t = tileAt(O[0], O[1], z);
    const raw = rawTile(z, t.x, t.y, ground, O);
    const h = raw.slice();
    shapeTile(h, z, t.x, t.y, groups);
    const k = (mx: number, my: number) => { const q = tileAt(...at(O, mx, my), z); return q.j * N + q.i; };
    // the foot: ground 30 m; the landing beyond it (south) is level at that height where the slope would have gone down the other way
    expect(h[k(0, -1.5)]).toBeCloseTo(30, 1);
    // the top: the ground there is 36 m; the landing beyond it (north) is 36 m
    expect(h[k(0, 21.5)]).toBeCloseTo(36, 1);
    // between the ends (the flight itself) the ground stays where it is, but for a little off under the treads: no trench up the slope
    expect(h[k(0, 10)]).toBeLessThanOrEqual(raw[k(0, 10)]!);
    expect(h[k(0, 10)]).toBeGreaterThan(raw[k(0, 10)]! - 0.3);
    expect(h[k(0, 10)]).toBeCloseTo(33, 0);
  });
});
