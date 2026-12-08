import { describe, expect, it } from 'vitest';
import type { BridgeSample, RoadNetSample } from '../../ext/types';
import { DEFAULT_PALETTE as C } from './deck';
import { buildScene, localFrame, type GroundAt, type Scene } from './scene';
import { KERB_W, PATH_TOP, ROAD_TOP } from './roads';

// The streets as slabs in a scene, one network: every street of level 0 and every bridge way a deck carries, along their whole way (ground, ramp, deck), the markings on them, the joints, the stairs.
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
  it('builds nothing for a raised road that is no bridge (the flat layer keeps it)', () => {
    const sc = sceneOf(net({ roads: [road([[0, 20], [60, 20]], { level: 1 })] }));
    expect(sc.stats.streets).toBe(0);
    expect(sc.streets.pos.length).toBe(0);
  });
  it('builds a bridge way no deck carries like a ground street, and joins its neighbours without a cap', () => {
    const lone = sceneOf(net({ roads: [road([[0, 0], [59, 0]], { bridge: true, level: 1 })] }));
    expect(lone.stats.streets).toBe(1);
    expect(Math.max(...zOf(lone.streets))).toBeCloseTo(100 + ROAD_TOP, 3);
    const a = road([[0, 0], [59, 0]]), b = road([[59, 0], [118, 0]], { bridge: true, level: 1 });
    const both = sceneOf(net({ roads: [a, b] }));
    // ends: a dead end at each side only (two round ends of 30 triangles), none at the joint
    expect(tris(both)).toBe(2 * 10 * 10 + 2 * 6 * 5);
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
  it('leaves out the markings of the levels above ground that are no bridge, and of a bridge where no street is built', () => {
    const sc = sceneOf(net({
      marks: [{ line: [ll(0, 0), ll(60, 0)], mid: 'a', level: 1, bridge: true }, { line: [ll(0, 9), ll(60, 9)], mid: 'a', level: 1, bridge: false }],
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
  id: 'b1', group: 'g', line: [ll(0, 0), ll(200, 0)], kind: 'road', widthM: 7.4, layer: 1, mid: 'a', tunnel: false, portals: [false, false], grounded: [true, true], joins: [[], []], needs: [], approach: [[ll(0, 0), ll(-250, 0)], null], area: null,
});

const tris = (sc: Scene) => sc.streets.pos.length / 9;

describe('a street is one surface where it meets another', () => {
  it('ends flat where it meets another street\'s end, and round only at a dead end', () => {
    const a = road([[0, 0], [59, 0]]), b = road([[59, 0], [118, 0]]);
    const both = sceneOf(net({ roads: [a, b] }));
    const alone = sceneOf(net({ roads: [a] }));
    // 10 segments of 6 m (10 triangles each) a street, and the two dead ends' round ends of 6 fans of 5 triangles: none at the joint
    expect(tris(both)).toBe(2 * 10 * 10 + 2 * 6 * 5);
    expect(tris(alone)).toBe(10 * 10 + 2 * 6 * 5);
    // the dead ends are round (reach past their points), the joint is covered: the two overlap a little
    expect(Math.min(...xOf(both.streets))).toBeLessThan(-2.9);
    expect(Math.max(...xOf(both.streets))).toBeGreaterThan(118 + 2.9);
    expect(xOf(both.streets).filter((x) => x > 59.01 && x < 59.5).length).toBeGreaterThan(0);
  });
  it('is one junction surface where several roads meet at one node, a footway there runs on as it was', () => {
    const slope: GroundAt = () => (x, y) => 100 + 0.02 * x + 0.01 * y;
    const sc = sceneOf(net({ roads: [road([[-40, 0], [0, 0]]), road([[0, 0], [40, 10]]), road([[0, 0], [0, -40]]), road([[0, 0], [-10, 30]], { cls: 'footway', path: true, width: 2 })] }), [], slope);
    expect(sc.stats.junctions).toBe(1);
    const footZ: number[] = [];
    for (let i = 0; i < sc.streets.pos.length; i += 3) {
      const [x, y, z] = [sc.streets.pos[i]!, sc.streets.pos[i + 1]!, sc.streets.pos[i + 2]!];
      if (z > 100 && Math.abs(Math.hypot(x, y) - 1) < 0.05) footZ.push(z);
    }
    // under the junction it lies a little lower than the kerb
    expect(footZ.some((z) => z > 100 && z < 100 + PATH_TOP)).toBe(true);
  });
  it('lays no centre line across a junction', () => {
    const roads = [road([[-60, 0], [0, 0]]), road([[0, 0], [60, 0]]), road([[0, 0], [0, 60]])];
    const marks = [{ line: [ll(-60, 0), ll(60, 0)], mid: 'a' as const, level: 0, bridge: false }];
    const sc = sceneOf(net({ roads, marks }));
    const near: number[] = [], far: number[] = [];
    for (let i = 0; i < sc.streets.pos.length; i += 3) {
      const [x, y, z] = [sc.streets.pos[i]!, sc.streets.pos[i + 1]!, sc.streets.pos[i + 2]!];
      // paint lies 3 cm over the asphalt, on the axis
      if (Math.abs(Math.abs(y) - 0.09) > 0.01 || Math.abs(z - (100 + ROAD_TOP + 0.03)) > 1e-3) continue;
      (Math.abs(x) < 2.5 ? near : far).push(x);
    }
    expect(near).toHaveLength(0);
    expect(far.length).toBeGreaterThan(0);
  });
});

describe('a street that runs onto a bridge: one surface from the ground over the ramp to the deck', () => {
  const west = road([[-260, 0], [0, 0]]), deck = road([[0, 0], [200, 0]], { bridge: true, level: 1 });
  const sc = sceneOf(net({ roads: [west, deck], marks: [{ line: [ll(-260, 0), ll(0, 0)], mid: 'a', level: 0, bridge: false }] }), [bridge()], cliff);
  const line = sc.lines.lines.find((l) => l.id === 'b1')!;
  /** the deck line's height at x (the deck is the line from the ramp's foot to the far end) */
  const deckZ = (x: number) => {
    const xsL = line.line.map((c) => toLocal(c)[0]);
    const i = xsL.findIndex((v, k) => k > 0 && v >= x);
    const [x0, x1] = [xsL[i - 1]!, xsL[i]!];
    return line.z[i - 1]! + ((line.z[i]! - line.z[i - 1]!) * (x - x0)) / (x1 - x0);
  };
  /** the vertices of the asphalt (|y| within the carriageway, above the skirts) with x in a range */
  const asphalt = (x0: number, x1: number) => {
    // the asphalt's edge and the kerb's inner edge are at one place, the kerb a step lower: the highest of each place is the asphalt
    const at = new Map<string, { x: number; y: number; z: number }>();
    for (let i = 0; i < sc.streets.pos.length; i += 3) {
      const [x, y, z] = [sc.streets.pos[i]!, sc.streets.pos[i + 1]!, sc.streets.pos[i + 2]!];
      const k = `${x.toFixed(3)},${y.toFixed(3)}`;
      if (x >= x0 && x <= x1 && Math.abs(y) > 2.99 && Math.abs(y) < 3.001 && z > 89.5 && z > (at.get(k)?.z ?? -Infinity)) at.set(k, { x, y, z });
    }
    return [...at.values()];
  };
  const widest = (x0: number, x1: number) => {
    let w = 0;
    for (let i = 0; i < sc.streets.pos.length; i += 3) if (sc.streets.pos[i]! >= x0 && sc.streets.pos[i]! <= x1 && sc.streets.pos[i + 2]! > 89.5) w = Math.max(w, Math.abs(sc.streets.pos[i + 1]!));
    return w;
  };

  it('has the ramp as part of the deck\'s line, down to its foot, which the map does not draw once the stage has the streets', () => {
    const foot = toLocal(line.line[0]!);
    expect(foot[0]).toBeLessThan(-120);
    expect(foot[0]).toBeGreaterThan(-200);
    expect(line.z[0]).toBeLessThan(90.5);
  });
  it('builds the street whole over the ramp: its top follows the ramp\'s height, rising from the ground to the deck', () => {
    const over = asphalt(-160, 0);
    expect(over.length).toBeGreaterThan(40);
    for (const v of over) expect(Math.abs(v.z - deckZ(v.x))).toBeLessThan(0.06);
    // down at the foot it comes to its own height over the ground, and the street goes on whole beyond it
    const far = asphalt(-259, -200);
    expect(far.length).toBeGreaterThan(10);
    for (const v of far) expect(v.z).toBeCloseTo(90 + ROAD_TOP, 1);
  });
  it('is continuous at the deck end: the street\'s top equals the deck\'s top within 0.02 m, and the width does not change', () => {
    const end = asphalt(-0.6, 0.6);
    expect(end.some((v) => v.x < -0.05)).toBe(true);
    expect(end.some((v) => v.x > 0.05)).toBe(true);
    for (const v of end) expect(Math.abs(v.z - deckZ(v.x))).toBeLessThan(0.02);
    // the ramp's last metres and the deck's first: the same width (the road and its kerbs)
    expect(widest(-12, -0.5)).toBeCloseTo(widest(0.5, 12), 3);
    expect(widest(0.5, 12)).toBeCloseTo(3 + KERB_W, 2);
  });
  it('is the deck\'s height on the bridge, a lip at its edge instead of a wall down to the ground, and the kerb a bridge\'s', () => {
    const z = asphalt(90, 110).map((v) => v.z);
    expect(Math.max(...z)).toBeCloseTo(deckZ(100), 1);
    expect(Math.min(...Array.from({ length: sc.streets.pos.length / 3 }, (_, k) => sc.streets.pos[k * 3 + 2]!).filter((_, k) => Math.abs(sc.streets.pos[k * 3]! - 100) < 3))).toBeGreaterThan(deckZ(100) - 1);
    expect(uses(sc.streets, C.kerb)).toBe(true);
  });
  it('has the deck\'s slab as the sidewalk beside the carriageway: its top is the path colour with the streets on the stage', () => {
    expect(uses(sc.structures, C.path)).toBe(true);
    const bare = buildScene({ items: [bridge()], net: null, origin, pal: C }, cliff, false);
    expect(uses(bare.structures, C.path)).toBe(false);
    expect(uses(bare.structures, C.slab)).toBe(true);
  });
  it('paints the bridge\'s centre line on the deck', () => {
    const withMarks = sceneOf(net({ roads: [west, deck], marks: [{ line: [ll(20, 0), ll(80, 0)], mid: 'a', level: 1, bridge: true }] }), [bridge()], cliff);
    const plain = sceneOf(net({ roads: [west, deck] }), [bridge()], cliff);
    expect(tris(withMarks)).toBeGreaterThan(tris(plain));
    expect(Math.max(...zOf(withMarks.streets))).toBeGreaterThan(deckZ(80) + 0.0);
  });
  it('without the bridge the same street is built whole', () => {
    const whole = sceneOf(net({ roads: [west] }), [], cliff);
    expect(Math.max(...xOf(whole.streets))).toBeGreaterThan(-5);
  });
});

describe('the stairs meet the street they lead to', () => {
  /** the top of the lowest tread: the highest face up just past the start of the flight at x = 40; a riser (0.16 m) over the flight's end there */
  const firstTread = (sc: Scene) => {
    const z: number[] = [];
    for (let i = 0; i < sc.streets.pos.length; i += 9) {
      const x = (sc.streets.pos[i]! + sc.streets.pos[i + 3]! + sc.streets.pos[i + 6]!) / 3;
      if (sc.streets.nor[i + 2]! > 0 && x > 40.02 && x < 40.3) z.push(Math.max(sc.streets.pos[i + 2]!, sc.streets.pos[i + 5]!, sc.streets.pos[i + 8]!));
    }
    return Math.max(...z);
  };
  const stairs = road([[40, 0], [48, 0]], { cls: 'steps', path: true, width: 2 });
  it('a stair end\'s height is the top of the footway it starts on', () => {
    const ground: GroundAt = () => (x) => (x <= 40 ? 100 + 0.01 * x : 100.4 + 0.5 * (x - 40));
    const sc = sceneOf(net({ roads: [road([[0, 0], [40, 0]], { cls: 'footway', path: true, width: 2 }), stairs] }), [], ground);
    expect(sc.stats.stairs).toBe(1);
    // the street stands on the smoothed ground, which rounds the kink at the foot of the flight by a few centimetres
    expect(Math.abs(firstTread(sc) - 0.16 - (100.4 + 0.07))).toBeLessThan(0.07);
  });
  it('a stair end that starts on a road is as high as the road there (not a footway\'s step lower)', () => {
    const ground: GroundAt = () => (x) => (x <= 40 ? 100 : 100 + 0.5 * (x - 40));
    const sc = sceneOf(net({ roads: [road([[0, 0], [40, 0]]), stairs] }), [], ground);
    expect(Math.abs(firstTread(sc) - 0.16 - (100 + ROAD_TOP))).toBeLessThan(0.05);
  });
});

describe('a tunnel\'s portal', () => {
  const tunnel = (): BridgeSample => ({
    id: 't1', group: 't', line: [ll(0, 0), ll(80, 0)], kind: 'road', widthM: 7.4, layer: -1, mid: 'a', tunnel: true, portals: [true, false], grounded: [false, false], joins: [[], []], needs: [], approach: [null, null], area: null,
  });
  it('the street goes on a few metres past the portal into its mouth, at the same width', () => {
    const sc = sceneOf(net({ roads: [road([[-60, 0], [0, 0]])] }), [tunnel()]);
    expect(Math.max(...xOf(sc.streets))).toBeGreaterThan(4);
    expect(Math.max(...xOf(sc.streets))).toBeLessThan(8);
    const y = sc.streets.pos.filter((_, i) => i % 3 === 1);
    expect(Math.max(...y)).toBeCloseTo(3 + KERB_W, 1);
  });
  it('a road into a tunnel goes down in the cutting, a road beside it stays up', () => {
    // a narrow trench, 4 m deep, before the portal: the smooth reading of the ground alone would carry the road over it
    const trench: GroundAt = () => (x, y) => (x < -1 && Math.abs(y) < 5 ? 96 : 100);
    const sc = sceneOf(net({ roads: [road([[-60, 0], [0, 0]]), road([[-60, 9], [60, 9]])] }), [tunnel()], trench);
    const z = (from: number, to: number) => { const out: number[] = []; for (let i = 0; i < sc.streets.pos.length; i += 3) if (sc.streets.pos[i]! > -30 && sc.streets.pos[i]! < 8 && sc.streets.pos[i + 1]! > from && sc.streets.pos[i + 1]! < to) out.push(sc.streets.pos[i + 2]!); return out; };
    expect(Math.max(...z(-3, 3))).toBeLessThan(96.5);
    expect(Math.min(...z(8, 10))).toBeGreaterThan(98);
  });
  it('retaining walls line the cutting from its floor to the ground, and stay under a street beside it', () => {
    const trench: GroundAt = () => (x, y) => (x < -1 && Math.abs(y) < 5 ? 96 : 100);
    const heights = (roads: ReturnType<typeof road>[], at: number) => {
      const sc = sceneOf(net({ roads }), [tunnel()], trench);
      const out: number[] = [];
      // the face of the wall, 0.3 m outside the tunnel's width
      for (let i = 0; i < sc.streets.pos.length; i += 3) if (sc.streets.pos[i]! < -2 && Math.abs(sc.streets.pos[i + 1]! - at) < 0.05) out.push(sc.streets.pos[i + 2]!);
      return out;
    };
    const into = road([[-60, 0], [0, 0]]);
    expect(Math.min(...heights([into], 4))).toBeLessThan(96);
    expect(Math.max(...heights([into], 4))).toBeGreaterThan(99.9);
    // a road at y = 6 covers the left wall: it ends under that road's surface
    expect(Math.max(...heights([into, road([[-70, 6], [20, 6]])], 4))).toBeLessThan(100 + ROAD_TOP - 0.05);
    // and has no coping there (its outer edge, 2.2 m outside the tunnel's width)
    expect(heights([into], 5.9).length).toBeGreaterThan(0);
    expect(heights([into, road([[-70, 6], [20, 6]])], 5.9)).toEqual([]);
  });
});

describe('every deck and ramp piece gets a surface, a net way or not', () => {
  const second = (): BridgeSample => ({ ...bridge(), id: 'b2', line: [ll(200, 0), ll(400, 0)], approach: [null, null], joins: [[{ id: 'b1', end: 1 }], []] });
  const first = (): BridgeSample => ({ ...bridge(), joins: [[], [{ id: 'b2', end: 0 }]] });
  const surfaceAt = (sc: Scene, x0: number, x1: number) => { const z: number[] = []; for (let i = 0; i < sc.streets.pos.length; i += 3) if (sc.streets.pos[i]! >= x0 && sc.streets.pos[i]! <= x1 && Math.abs(sc.streets.pos[i + 1]!) > 2.99 && Math.abs(sc.streets.pos[i + 1]!) < 3.01) z.push(sc.streets.pos[i + 2]!); return z; };

  it('builds the second of two pieces in a row from its own line when no net way matches it, as wide as a way would be', () => {
    const sc = sceneOf(net({ roads: [road([[0, 0], [200, 0]], { bridge: true, level: 1 })] }), [first(), second()], cliff);
    const z = surfaceAt(sc, 250, 350);
    expect(z.length).toBeGreaterThan(10);
    // carriageway 7.4 - 1.4 = 6 m: the kerb reaches 3.7 m
    expect(Math.max(...sc.streets.pos.filter((_, i) => i % 3 === 1 && sc.streets.pos[i - 1]! > 250))).toBeCloseTo(3 + KERB_W, 1);
    // the same surface as a net way gives it
    const withWay = sceneOf(net({ roads: [road([[0, 0], [200, 0]], { bridge: true, level: 1 }), road([[200, 0], [400, 0]], { bridge: true, level: 1 })] }), [first(), second()], cliff);
    expect(Math.max(...surfaceAt(withWay, 250, 350))).toBeCloseTo(Math.max(...z), 0);
  });
  it('builds the ramp of a piece no net street runs along, and the ground street at its foot has no round end', () => {
    const foot = toLocal(sceneOf(net({}), [first()], cliff).lines.lines.find((l) => l.id === 'b1')!.line[0]!)[0];
    const ground = net({ roads: [road([[-260, 0], [foot, 0]])] });
    const [both, g, r] = [sceneOf(ground, [first()], cliff), sceneOf(ground, [], cliff), sceneOf(net({}), [first()], cliff)];
    expect(tris(r)).toBeGreaterThan(0);
    // the street alone has a round end (30 triangles) at the foot as at its west end; with the ramp built there it has none (the ramp's own foot end is flat)
    expect(tris(both)).toBe(tris(g) + tris(r) - 30);
  });
});

describe('the terrain the shapes raise is what a street lies on', () => {
  it('a ground street crossing a bridge-end pad is at least the pad\'s height plus ROAD_TOP along the pad (not under the raised terrain)', () => {
    // a deck on flat ground with a ramp: the pad levels the terrain to the deck's top at its west end, a street across it lies on that
    const sc = sceneOf(net({ roads: [road([[-3, -18], [-3, 18]])] }), [{ ...bridge(), approach: [[ll(0, 0), ll(-250, 0)], null] }], () => () => 100);
    const padZ = sc.shapes.flatMap((g) => g.shapes).find((s) => s.kind === 'pad');
    expect(padZ).toBeDefined();
    const level = (padZ as { z: number }).z;
    // the asphalt's edge (the kerb's inner edge, a step lower, is at the same place): the highest vertex of each place
    const at = new Map<string, number>();
    for (let i = 0; i < sc.streets.pos.length; i += 3) {
      const [x, y, z] = [sc.streets.pos[i]!, sc.streets.pos[i + 1]!, sc.streets.pos[i + 2]!];
      if (Math.abs(y) < 0.01 && Math.abs(Math.abs(x + 3) - 3) < 0.01 && z > 99) at.set(`${x.toFixed(2)},${y.toFixed(2)}`, Math.max(z, at.get(`${x.toFixed(2)},${y.toFixed(2)}`) ?? -Infinity));
    }
    const tops = [...at.values()];
    expect(tops.length).toBeGreaterThan(0);
    for (const z of tops) expect(z).toBeGreaterThanOrEqual(level + ROAD_TOP - 0.02);
  });
});

describe('a way under a higher surface', () => {
  const pathVertices = (sc: Scene) => {
    const out: { x: number; y: number }[] = [];
    for (let i = 0; i < sc.streets.pos.length; i += 3) if ([0, 1, 2].every((k) => Math.abs(sc.streets.col[i + k]! / 65535 * 2 - C.path[k]!) < 1e-3)) out.push({ x: sc.streets.pos[i]!, y: sc.streets.pos[i + 1]! });
    return out;
  };
  it('a level-0 path crossing under a bridge road at nearly its height is not built under the road\'s footprint, but on both sides of it', () => {
    const bridgeRoad = road([[0, 0], [100, 0]], { bridge: true, level: 1 });
    const path = road([[50, -30], [50, 30]], { cls: 'footway', path: true, width: 2 });
    const sc = sceneOf(net({ roads: [bridgeRoad, path] }));
    const v = pathVertices(sc).filter((q) => Math.abs(q.x - 50) < 1.5);
    expect(v.filter((q) => Math.abs(q.y) < 3.7).length).toBe(0);
    expect(v.some((q) => q.y > 5)).toBe(true);
    expect(v.some((q) => q.y < -5)).toBe(true);
    // a path of the same level that crosses (a junction) is whole
    const same = sceneOf(net({ roads: [road([[0, 0], [100, 0]]), path] }));
    expect(pathVertices(same).filter((q) => Math.abs(q.x - 50) < 1.5 && Math.abs(q.y) < 3.7).length).toBeGreaterThan(0);
  });
  it('a way that goes on along the higher one is not cut (the street up a ramp, a footway beside a road)', () => {
    const sc = sceneOf(net({ roads: [road([[0, 0], [100, 0]], { bridge: true, level: 1 }), road([[-50, 0], [0, 0]])] }));
    // the ground street ends at the bridge's end whole: its asphalt reaches it
    const xs = xOf(sc.streets).filter((x) => x > -3 && x < 0.5);
    expect(xs.length).toBeGreaterThan(0);
  });
});
