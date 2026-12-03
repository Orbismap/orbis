import { describe, expect, it } from 'vitest';
import type { BridgeSample, RoadNetSample } from '../../ext/types';
import { DEFAULT_PALETTE as C } from './deck';
import { buildScene, localFrame, type GroundAt, type Scene } from './scene';
import { ROAD_TOP } from './roads';

// The streets at ground level as slabs in a scene: every street of level 0, the markings on them, and the ramp of a bridge left to its line.
const origin: [number, number] = [13.4, 52.5];
const { fromLocal, toLocal } = localFrame(origin);
const ll = (x: number, y: number) => fromLocal([x, y]);
const road = (pts: [number, number][], o: Partial<RoadNetSample['roads'][number]> = {}): RoadNetSample['roads'][number] => ({ line: pts.map(([x, y]) => ll(x, y)), cls: 'residential', width: 6, mid: '', level: 0, path: false, bridge: false, ...o });
const net = (o: Partial<RoadNetSample>): RoadNetSample => ({ id: 'n', roads: [], marks: [], arrows: [], zebras: [], ...o });
const flat: GroundAt = () => () => 100;
const sceneOf = (n: RoadNetSample, items: BridgeSample[] = [], ground: GroundAt = flat): Scene => buildScene({ items, net: n, origin, pal: C }, ground, false);
const zOf = (m: { pos: Float32Array }) => { const z: number[] = []; for (let i = 2; i < m.pos.length; i += 3) z.push(m.pos[i]!); return z; };
const xOf = (m: { pos: Float32Array }) => { const x: number[] = []; for (let i = 0; i < m.pos.length; i += 3) x.push(m.pos[i]!); return x; };
/** the colours (one per vertex) of a mesh as the build stores them (half their value, 16 bits) that are those of a palette entry */
const uses = (m: { col: Uint16Array }, c: readonly number[]) => {
  for (let i = 0; i < m.col.length; i += 3) if ([0, 1, 2].every((k) => Math.abs(m.col[i + k]! / 65535 * 2 - c[k]!) < 1e-3)) return true;
  return false;
};

describe('what the slabs cost', () => {
  it('a hundred metres of street is a few hundred triangles: the slab with its kerbs and edges, its centre line and the round ends', () => {
    const plain = sceneOf(net({ roads: [road([[0, 0], [100, 0]])] }));
    const marked = sceneOf(net({ roads: [road([[0, 0], [100, 0]])], marks: [{ line: [ll(0, 0), ll(100, 0)], mid: 'a', level: 0, bridge: false }] }));
    const tris = (sc: Scene) => sc.streets.pos.length / 9;
    // 17 segments of 6 m, a surface, two kerbs and two edges each (10 triangles), two round ends of 6 fans each (5 triangles per fan)
    expect(tris(plain)).toBe(17 * 10 + 2 * 6 * 5);
    // twelve dashes of 3 m in 100 m, each a quad or two (the line is densified at 2 m): some fifty triangles
    expect(tris(marked) - tris(plain)).toBe(46);
  });
  it('a footway is cheaper than a road (no kerb): six triangles a segment', () => {
    const sc = sceneOf(net({ roads: [road([[0, 0], [100, 0]], { cls: 'footway', path: true, width: 2 })] }));
    expect(sc.streets.pos.length / 9).toBeLessThan(17 * 10);
  });
});

describe('the streets at ground level in a scene', () => {
  it('builds a slab for a street of level 0, as a deck rests on the ground: the asphalt on top, the kerb below, the edge in the ground', () => {
    const sc = sceneOf(net({ roads: [road([[0, 0], [60, 0]])] }));
    expect(sc.stats.streets).toBe(1);
    const z = zOf(sc.streets);
    expect(Math.max(...z)).toBeCloseTo(100 + ROAD_TOP, 4);
    expect(Math.min(...z)).toBeLessThan(100);
    expect(uses(sc.streets, C.road)).toBe(true);
    expect(uses(sc.streets, C.groundKerb) || uses(sc.streets, C.kerb)).toBe(true);
    // costs triangles, but only in the streets mesh: nothing casts shadows from the ground
    expect(sc.streets.pos.length / 9).toBeGreaterThan(20);
    expect(sc.structures.pos.length).toBe(0);
  });
  it('builds a footway and a cycle way in their colours without a kerb', () => {
    const foot = sceneOf(net({ roads: [road([[0, 0], [30, 0]], { cls: 'footway', path: true, width: 2 })] }));
    expect(uses(foot.streets, C.path)).toBe(true);
    expect(uses(foot.streets, C.kerb) || uses(foot.streets, C.groundKerb)).toBe(false);
    const cycle = sceneOf(net({ roads: [road([[0, 0], [30, 0]], { cls: 'cycle', path: true, width: 2 })] }));
    expect(uses(cycle.streets, C.cycle)).toBe(true);
  });
  it('builds nothing for a street on a bridge (the deck is the bridge\'s) or above level 0 that is no bridge (the flat layer keeps it)', () => {
    const sc = sceneOf(net({ roads: [road([[0, 0], [60, 0]], { bridge: true, level: 1 }), road([[0, 20], [60, 20]], { level: 1 })] }));
    expect(sc.stats.streets).toBe(0);
    expect(sc.streets.pos.length).toBe(0);
  });
  it('paints centre lines, arrows and zebras on the slab, a little over it', () => {
    const sc = sceneOf(net({
      roads: [road([[0, 0], [60, 0]])],
      marks: [{ line: [ll(0, 0), ll(60, 0)], mid: 'a', level: 0, bridge: false }],
      arrows: [{ at: ll(30, 0), rot: 90, level: 0, bridge: false }],
      zebras: [{ stripes: [[ll(40, -2), ll(41, -2), ll(41, 2), ll(40, 2)]], level: 0, bridge: false }],
    }));
    expect(uses(sc.streets, C.mark)).toBe(true);
    expect(Math.max(...zOf(sc.streets))).toBeGreaterThan(100 + ROAD_TOP);
    expect(Math.max(...zOf(sc.streets))).toBeLessThan(100 + ROAD_TOP + 0.1);
  });
  it('leaves out the markings of a bridge and of the levels above ground', () => {
    const sc = sceneOf(net({
      marks: [{ line: [ll(0, 0), ll(60, 0)], mid: 'a', level: 1, bridge: true }],
      arrows: [{ at: ll(30, 0), rot: 90, level: 1, bridge: true }],
      zebras: [{ stripes: [[ll(40, -2), ll(41, -2), ll(41, 2), ll(40, 2)]], level: 1, bridge: true }],
    }));
    expect(sc.streets.pos.length).toBe(0);
  });
  it('a street that ends on another has no round end there, a dead end has', () => {
    const t = sceneOf(net({ roads: [road([[0, 0], [60, 0]]), road([[30, 0], [30, 40]])] }));
    const dead = sceneOf(net({ roads: [road([[30, 0], [30, 40]])] }));
    // the side road's end at y = 0 lies on the main road: nothing of it reaches below the main road's kerb
    expect(Math.min(...t.streets.pos.filter((_, i) => i % 3 === 1))).toBeGreaterThan(-3.7 - 0.01);
    expect(Math.min(...dead.streets.pos.filter((_, i) => i % 3 === 1))).toBeLessThan(-2.9);
  });
  it('a nearly level flight of steps is a footway slab in the colour of steps; a real flight is stairs', () => {
    const steps = (rise: number) => sceneOf(net({ roads: [road([[0, 0], [8, 0]], { cls: 'steps', path: true, width: 2 })] }), [], () => (x) => 100 + (rise * x) / 8);
    const level = steps(0.1);
    expect(level.stats.stairs).toBe(0);
    expect(level.stats.streets).toBe(0);
    expect(uses(level.streets, C.steps)).toBe(true);
    const flight = steps(4);
    expect(flight.stats.stairs).toBe(1);
  });
});

/** a bridge from x = 0 to x = 200 east on ground that falls away to the west: the ramp on the road beyond its start comes down at 6 % until it meets the ground */
const cliff: GroundAt = () => (x) => (x < 0 ? Math.max(90, 100 + 0.5 * x) : 100);
const bridge = (): BridgeSample => ({
  id: 'b1', group: 'g', line: [ll(0, 0), ll(200, 0)], kind: 'road', widthM: 8, layer: 1, mid: 'a', tunnel: false, portals: [false, false], grounded: [true, true], joins: [[], []], needs: [], approach: [[ll(0, 0), ll(-250, 0)], null], area: null,
});

describe('the street under a ramp is the ramp\'s line, the slab meets it at the foot', () => {
  const west = road([[-260, 0], [0, 0]]);
  const sc = sceneOf(net({ roads: [west], marks: [{ line: [ll(-260, 0), ll(0, 0)], mid: 'a', level: 0, bridge: false }] }), [bridge()], cliff);
  const ramp = sc.lines.lines.find((l) => l.id === 'b1')!;

  it('has the ramp as part of the deck\'s line, down to its foot', () => {
    expect(ramp).toBeDefined();
    const foot = toLocal(ramp.line[0]!);
    // the 6 % grade from the deck's end down to the ground at 90 m: some 160 m of ramp
    expect(foot[0]).toBeLessThan(-120);
    expect(foot[0]).toBeGreaterThan(-200);
    expect(ramp.z[0]).toBeLessThan(90.5);
  });
  it('builds the slab only beyond the ramp: none of it over the ramp, where the terrain is filled up to the line', () => {
    expect(sc.stats.streets).toBe(1);
    const foot = toLocal(ramp.line[0]!)[0];
    const x = xOf(sc.streets);
    // the slab and its paint start at the foot, a few metres over the ramp's last metres (no gap): nothing further east, whatever the round caps
    expect(Math.max(...x)).toBeLessThan(foot + 3);
    expect(Math.max(...x)).toBeGreaterThan(foot - 0.5);
    expect(Math.min(...x)).toBeLessThan(-250);
  });
  it('comes up to the ramp\'s height at the foot, no step: the slab\'s top there is the ramp\'s, rising to the street\'s own', () => {
    const foot = toLocal(ramp.line[0]!)[0];
    const near: number[] = [];
    for (let i = 0; i < sc.streets.pos.length; i += 3) if (Math.abs(sc.streets.pos[i + 1]!) < 3.01 && sc.streets.pos[i]! > foot - 3 && sc.streets.pos[i]! < foot + 0.5 && sc.streets.pos[i + 2]! > 89) near.push(sc.streets.pos[i + 2]!);
    expect(near.length).toBeGreaterThan(0);
    expect(Math.max(...near)).toBeLessThan(90 + ROAD_TOP + 0.01);
    expect(Math.max(...near)).toBeGreaterThan(90 + 0.04);
  });
  it('has no round end where the ramp takes over', () => {
    const foot = toLocal(ramp.line[0]!)[0];
    // a round end would reach 3 m (the half width) beyond the slab's start
    expect(Math.max(...xOf(sc.streets))).toBeLessThan(foot + 0.01 + 2.5);
  });
  it('without the bridge the same street is built whole', () => {
    const whole = sceneOf(net({ roads: [west] }), [], cliff);
    expect(Math.max(...xOf(whole.streets))).toBeGreaterThan(-5);
  });
});
