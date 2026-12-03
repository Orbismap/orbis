import { describe, expect, it } from 'vitest';
import type { BridgeSample, RoadNetSample } from '../../ext/types';
import { buildPortal, DEFAULT_PALETTE as C, densify, type XY } from './deck';
import { stairProfile } from './roads';
import { buildScene, localFrame, type GroundAt } from './scene';
import { cuttingWalls, TUNNEL_COVER_M, TUNNEL_GRADE, tunnelProfile, WALL_MAX_M, WALL_MIN_M } from './tunnels';

/** a hill over the line: flat ground of 100 m outside [0, len], rising to `top` m over its middle */
const hill = (len: number, top: number) => (x: number) => (x <= 0 || x >= len ? 100 : 100 + top * Math.sin((Math.PI * x) / len) ** 2);
const along = (len: number, step = 6) => { const s: number[] = []; for (let d = 0; d < len; d += step) s.push(d); s.push(len); return s; };

describe('tunnelProfile', () => {
  const len = 270, s = along(len), h = hill(len, 36);
  const ground = s.map(h);
  const ease = TUNNEL_COVER_M / TUNNEL_GRADE.road;

  it('is at the cutting level at both portals and stays under the terrain by the cover inside the hill', () => {
    const z = tunnelProfile(s, ground, [{ end: 0, level: 100 }, { end: 1, level: 100 }]);
    expect(z[0]).toBeCloseTo(100, 9);
    expect(z[z.length - 1]).toBeCloseTo(100, 9);
    s.forEach((d, i) => { if (d >= ease && d <= len - ease) expect(z[i]!).toBeLessThanOrEqual(ground[i]! - TUNNEL_COVER_M + 1e-9); });
    // and never over the terrain (but for the road's own level at a portal)
    z.forEach((v, i) => expect(v).toBeLessThanOrEqual(Math.max(ground[i]!, 100) + 1e-9));
  });
  it('is continuous: no step steeper than the grade, from end to end', () => {
    const z = tunnelProfile(s, ground, [{ end: 0, level: 100 }, { end: 1, level: 104 }]);
    for (let i = 1; i < z.length; i++) expect(Math.abs(z[i]! - z[i - 1]!)).toBeLessThanOrEqual(TUNNEL_GRADE.road * (s[i]! - s[i - 1]!) + 1e-9);
  });
  it('runs straight between two portals where the hill allows it (under a high hill), at the levels of both', () => {
    const flat = s.map(() => 300);
    const z = tunnelProfile(s, flat, [{ end: 0, level: 100 }, { end: 1, level: 106 }]);
    expect(z[0]).toBeCloseTo(100, 9);
    expect(z[z.length - 1]).toBeCloseTo(106, 6);
    expect(z[Math.floor(z.length / 2)]).toBeCloseTo(103, 0);
  });
  it('holds the one portal\'s level, dipping under the terrain where it must', () => {
    const z = tunnelProfile(s, ground, [{ end: 0, level: 100 }]);
    expect(z[0]).toBeCloseTo(100, 9);
    expect(Math.max(...z.slice(1).map((v, i) => v - ground[i + 1]!))).toBeLessThanOrEqual(1e-9);
    // over the flat ground at the far end: the road is at the cover under the terrain there (it did not come up)
    expect(z[z.length - 1]!).toBeLessThanOrEqual(100 - TUNNEL_COVER_M + 1e-9);
  });
  it('dives under flat ground within the length one grade needs (an underpass), not at once at the portal', () => {
    const z = tunnelProfile(along(100), along(100).map(() => 100), [{ end: 0, level: 100 }, { end: 1, level: 100 }]);
    expect(z[0]).toBeCloseTo(100, 9);
    expect(z[1]!).toBeGreaterThan(100 - TUNNEL_COVER_M);
    expect(z[Math.floor(z.length / 2)]!).toBeCloseTo(100 - TUNNEL_COVER_M, 6);
  });
  it('is the same for the same input and empty for none', () => {
    expect(tunnelProfile(s, ground, [{ end: 0, level: 100 }])).toEqual(tunnelProfile(s, ground, [{ end: 0, level: 100 }]));
    expect(tunnelProfile([], [], [])).toEqual([]);
  });
});

describe('cuttingWalls', () => {
  // a cutting out of a portal towards -x, the road at 100; the terrain beside it (y beyond 4 m) stands 8 m over the road up to 20 m from the portal, then falls to the road
  const line: XY[] = [0, 6, 12, 18, 24, 30, 36].map((d) => [-d, 0] as XY);
  const z = line.map(() => 100);
  const ground = (x: number, y: number) => (Math.abs(y) > 3 && x > -20 ? 108 : 100);
  it('holds the terrain back along the cutting (the left of the way out is the south here, the way out being west): as high as the terrain stands over the road (at most the cap), a lip more, ending where it comes down', () => {
    for (const side of [1, -1] as const) {
      const runs = cuttingWalls(line, z, 3.5, side, ground);
      expect(runs.length).toBeGreaterThan(2);
      expect(runs.length).toBeLessThan(line.length - 1);
      for (const r of runs) { expect(r.ha).toBeGreaterThan(0); expect(r.ha).toBeLessThanOrEqual(WALL_MAX_M + 0.5); expect(Math.sign(r.a[1])).toBe(-side); }
      expect(runs[0]!.a[0]).toBeCloseTo(0, 6);
    }
  });
  it('has none where the terrain beside the road is no higher than WALL_MIN_M over it', () => {
    expect(cuttingWalls(line, z, 3.5, 1, () => 100 + WALL_MIN_M - 0.1)).toEqual([]);
  });
});

describe('buildPortal: the mouth', () => {
  const f = Math.fround;
  const highest = (p: Float32Array) => { let h = -Infinity; for (let i = 2; i < p.length; i += 3) h = Math.max(h, p[i]!); return h; };
  const base = { at: [0, 0] as XY, into: [1, 0] as XY, width: 7, kind: 'road' as const, ground: 120 };
  const plain = buildPortal(base);
  // the way out is west (-x): its left is the south
  const wall = { a: [0, -4.2] as XY, b: [-6, -4.2] as XY, za: 120, zb: 120, ha: 5, hb: 3 };
  const walled = buildPortal({ ...base, behind: 129, walls: { left: [wall], right: [{ ...wall, a: [0, 4.2], b: [-6, 4.2] }] } });

  it('has the dark bore on the face of the opening: two shades, the deep dark inside the lining, on the road\'s level and not above the opening', () => {
    const bore: number[] = [];
    for (let i = 0; i < plain.pos.length / 3; i++) if (plain.col[i * 3] === f(C.bore[0]) && plain.col[i * 3 + 1] === f(C.bore[1]) && plain.col[i * 3 + 2] === f(C.bore[2])) bore.push(plain.pos[i * 3]!, plain.pos[i * 3 + 1]!, plain.pos[i * 3 + 2]!);
    expect(bore.length).toBeGreaterThan(0);
    for (let i = 0; i < bore.length; i += 3) { expect(bore[i]!).toBeLessThan(0.2); expect(bore[i + 2]!).toBeGreaterThanOrEqual(120); expect(bore[i + 2]!).toBeLessThanOrEqual(124.8); expect(Math.abs(bore[i + 1]!)).toBeLessThanOrEqual(3.8); }
  });
  it('raises the headwall to the hill behind it, but not more than the cap over the lintel', () => {
    const lintel = 120 + 4.8 + 1.4;
    // no hill known: the lintel and a lip of 0.4 m
    expect(highest(plain.pos)).toBeCloseTo(lintel + 0.4, 4);
    expect(highest(walled.pos)).toBeCloseTo(129.4, 4);
    expect(highest(buildPortal({ ...base, behind: 200 }).pos)).toBeCloseTo(lintel + 5, 4);
  });
  it('adds the retaining walls along the cutting, on both sides, in front of the face, whole triangles', () => {
    expect(walled.pos.length).toBeGreaterThan(plain.pos.length);
    expect(walled.pos.length % 9).toBe(0);
    let out = 0;
    for (let i = 0; i < walled.pos.length; i += 3) if (walled.pos[i]! < -5.9 && Math.abs(walled.pos[i + 1]!) > 4) out++;
    expect(out).toBeGreaterThan(0);
    let lowest = Infinity;
    for (let i = 2; i < walled.pos.length; i += 3) lowest = Math.min(lowest, walled.pos[i]!);
    expect(lowest).toBeGreaterThan(119);
  });
});

/** a tunnel under a hill, 270 m, the ground flat at 100 m outside it */
const origin: [number, number] = [13.4, 52.5];
const tunnel = (o: Partial<BridgeSample> = {}): BridgeSample => ({
  id: 'tunnel1', group: 'tg', line: [[13.4, 52.5], [13.404, 52.5]], kind: 'road', widthM: 8, layer: -1, mid: '', tunnel: true, portals: [true, true], grounded: [false, false], joins: [[], []], needs: [], approach: [null, null], area: null, ...o,
});
// a bank beside the cutting at the west portal
const hillGround: GroundAt = () => (x, y) => hill(271, 36)(x) + (Math.abs(y) > 5 && x < 0 && x > -25 ? 8 : 0);
const sceneOf = (items: BridgeSample[], net: RoadNetSample | null = null, ground: GroundAt = hillGround) => buildScene({ items, net, origin, pal: C }, ground, false);

describe('a tunnel in a scene', () => {
  const sc = sceneOf([tunnel()]);
  const line = sc.lines.lines.find((l) => l.level === -1)!;

  it('has a line at level -1 from portal to portal, listed among the tunnels, and no group of bridges', () => {
    expect(line).toBeDefined();
    expect(sc.lines.tunnels).toEqual(['tunnel1']);
    expect(sc.lines.groups).toEqual([]);
    expect(line.kind).toBe('road');
    expect(line.line[0]![0]).toBeCloseTo(13.4, 6);
    expect(line.line[line.line.length - 1]![0]).toBeCloseTo(13.404, 5);
    expect(line.z).toHaveLength(line.line.length);
  });
  it('is at the cutting level at the portals and under the terrain inside, stepping no steeper than the grade', () => {
    const { toLocal } = localFrame(origin);
    expect(line.z[0]).toBeCloseTo(100, 1);
    expect(line.z[line.z.length - 1]).toBeCloseTo(100, 1);
    line.line.forEach((c, i) => {
      const [x] = toLocal(c);
      if (x > 30 && x < 240) expect(line.z[i]!).toBeLessThanOrEqual(hill(271, 36)(x) - TUNNEL_COVER_M + 0.01);
      if (i) expect(Math.abs(line.z[i]! - line.z[i - 1]!)).toBeLessThanOrEqual(TUNNEL_GRADE.road * Math.hypot(...toLocal(c).map((v, k) => v - toLocal(line.line[i - 1]!)[k]!)) + 0.01);
    });
  });
  it('builds the mouths (walls, headwall, bore) at the portals and shapes the terrain with the cuttings', () => {
    expect(sc.structures.pos.length).toBeGreaterThan(0);
    expect(sc.shapes.filter((g) => g.id.startsWith('t:'))).toHaveLength(2);
    // the walls reach out of the portal: some vertices of the structures lie beyond it
    let beyond = 0;
    for (let i = 0; i < sc.structures.pos.length; i += 3) if (sc.structures.pos[i]! < -2) beyond++;
    expect(beyond).toBeGreaterThan(0);
  });
  it('has a line from the one portal there is, and none for a railway or a tunnel without portals', () => {
    expect(sceneOf([tunnel({ portals: [true, false] })]).lines.lines.filter((l) => l.level === -1)).toHaveLength(1);
    expect(sceneOf([tunnel({ kind: 'rail' })]).lines.lines.filter((l) => l.level === -1)).toHaveLength(0);
    expect(sceneOf([tunnel({ portals: [false, false] })]).lines.lines).toHaveLength(0);
  });
  it('is the same build twice, to the last number', () => {
    const again = sceneOf([tunnel()]);
    expect(again.lines).toEqual(sc.lines);
    expect(Array.from(again.structures.pos)).toEqual(Array.from(sc.structures.pos));
  });
  it('is none of it with no tunnels', () => {
    const none = sceneOf([]);
    expect(none.lines).toEqual({ lines: [], groups: [], tunnels: [] });
  });
});

describe('the profile of a flight of steps', () => {
  const line: XY[] = [[0, 0], [10, 0], [20, 0]];
  it('runs from the first end to the other at the height of the treads: a little over the straight slope, by half a riser', () => {
    const r = stairProfile(line, 100, 106)!;
    expect(r.p).toEqual(line);
    expect(r.z[0]).toBeCloseTo(100 + 0.08 + 0, 1);
    expect(r.z[2]).toBeCloseTo(106 + 0.08, 1);
    expect(r.z[1]! - r.z[0]!).toBeCloseTo(3, 6);
  });
  it('follows the hint\'s incline when the terrain does not say otherwise, and the terrain when it does', () => {
    // the end says "up" but both ends read nearly alike: the higher height goes to the end
    const up = stairProfile(line, 100.4, 100.2 + 2, { incline: 'down' })!;
    expect(up.z[0]!).toBeGreaterThan(up.z[2]!);
    // the terrain says the end is 6 m higher: it wins over "down"
    const dem = stairProfile(line, 100, 106, { incline: 'down' })!;
    expect(dem.z[2]!).toBeGreaterThan(dem.z[0]!);
  });
  it('is none for a flight that is not built: under two risers, or no length', () => {
    expect(stairProfile(line, 100, 100.2)).toBeNull();
    expect(stairProfile([[0, 0], [0.2, 0]], 100, 106)).toBeNull();
  });
});

describe('steps in a scene', () => {
  const net: RoadNetSample = { id: 'n', roads: [{ line: [[13.4, 52.5], [13.4003, 52.5]], cls: 'steps', width: 2, mid: '', level: 0, path: true, bridge: false }], marks: [], arrows: [], zebras: [] };
  const slope: GroundAt = () => (x) => 100 + 0.3 * x;
  const sc = sceneOf([], net, slope);

  it('give the dashes a line with the flight\'s profile, rising from the first end to the last, on the 1e-7 grid; the stage keeps the treads and no flat layer is pulled', () => {
    const l = sc.lines.lines.find((x) => x.kind === 'steps')!;
    expect(l).toBeDefined();
    expect(l.level).toBe(0);
    expect(l.group).toBe('');
    expect(l.z[l.z.length - 1]! - l.z[0]!).toBeGreaterThan(4);
    expect(sc.lines.groups).toEqual([]);
    expect(sc.stats.stairs).toBe(1);
    expect(sc.streets.pos.length).toBeGreaterThan(0);
    for (const [lng] of l.line) expect(Math.abs(lng * 1e7 - Math.round(lng * 1e7))).toBeLessThan(1e-3);
  });
  it('has no line for steps that are not built (a rise under two risers)', () => {
    const level = sceneOf([], net, () => () => 100);
    expect(level.lines.lines.filter((x) => x.kind === 'steps')).toHaveLength(0);
  });
});

describe('densify is what the profile is sampled on', () => {
  it('keeps both ends', () => {
    const { p } = densify([[0, 0], [100, 0]]);
    expect(p[0]).toEqual([0, 0]);
    expect(p[p.length - 1]).toEqual([100, 0]);
  });
});
