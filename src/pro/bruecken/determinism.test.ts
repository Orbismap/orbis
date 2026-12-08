// The same bridge in, the same deck out: whatever order its pieces come in, wherever the build's origin is, solved now or taken from the cache.
// Solves the Liebknechtbrücke of Berlin (fixtures/: its pieces as the base publishes them, the elevation tiles around it) with the real solver.
// That the base publishes the same pieces whatever the tiles and the view is tested in `features/bruecken3d/determinism.test.ts`.
import { beforeAll, describe, expect, it } from 'vitest';
import type { BridgeSample } from '../../ext/types';
import { bridgeGroups } from './groups';
import { forgetSolved, solveBridges, type GroundAt } from './scene';
import { fixtureGround, liebknechtSamples, liebknechtScene, LIEBKNECHT, meshHash, solveAll, type Solved } from './testkit';

const CM = 0.01;
let groundAt: GroundAt;
let samples: BridgeSample[];
beforeAll(async () => { groundAt = await fixtureGround(); samples = liebknechtSamples(); forgetSolved(); });

const shuffled = <T>(list: readonly T[], seed: number) => { const a = list.slice(); let s = seed; for (let i = a.length - 1; i > 0; i--) { s = (s * 1103515245 + 12345) & 0x7fffffff; const j = s % (i + 1); [a[i], a[j]] = [a[j]!, a[i]!]; } return a; };

/** the two runs have the same pieces, with the same heights and the same piers to a centimetre */
function expectSame(a: Map<string, Solved>, b: Map<string, Solved>) {
  expect([...b.keys()].sort()).toEqual([...a.keys()].sort());
  for (const [k, x] of a) {
    const y = b.get(k)!;
    expect(y.z).toHaveLength(x.z.length);
    x.z.forEach((z, i) => expect(Math.abs(y.z[i]! - z), `${k.slice(0, 40)} point ${i}`).toBeLessThan(CM));
    expect(y.piers).toHaveLength(x.piers.length);
    x.piers.forEach((d, i) => expect(Math.abs(y.piers[i]! - d), `${k.slice(0, 40)} pier ${i}`).toBeLessThan(CM));
    x.left.forEach((w, i) => expect(Math.abs(y.left[i]! - w), `${k.slice(0, 40)} left ${i}`).toBeLessThan(CM));
    x.right.forEach((w, i) => expect(Math.abs(y.right[i]! - w), `${k.slice(0, 40)} right ${i}`).toBeLessThan(CM));
  }
}

describe('the Liebknechtbrücke solved', () => {
  const origin = LIEBKNECHT;
  const reference = () => solveAll(samples, groundAt, origin);

  it('has the pieces of one group, each solved', () => {
    expect(reference().size).toBe(samples.length);
    expect(bridgeGroups(samples)).toHaveLength(1);
  });
  describe('whatever order the pieces come in', () => {
    for (const seed of [1, 2, 3]) it(`shuffled ${seed}`, () => expectSame(reference(), solveAll(shuffled(samples, seed), groundAt, origin)));
    it('reversed', () => expectSame(reference(), solveAll(samples.slice().reverse(), groundAt, origin)));
  });
  describe('wherever the origin is', () => {
    it('1 km north', () => expectSame(reference(), solveAll(samples, groundAt, [origin[0], origin[1] + 0.009])));
    it('1 km south-east', () => expectSame(reference(), solveAll(samples, groundAt, [origin[0] + 0.009, origin[1] - 0.006])));
    it('4 km away', () => expectSame(reference(), solveAll(samples, groundAt, [origin[0] + 0.03, origin[1] + 0.02])));
  });
  it('is in the same place at any origin (the pieces move with it)', () => {
    const near = solveBridges(samples, origin, groundAt, false), far = solveBridges(samples, [origin[0] + 0.03, origin[1] + 0.02], groundAt, false);
    const [a, b] = [near.pieces[0]!, far.pieces[0]!];
    // metres east of the first point: the same bridge, 0.03 degrees of longitude (some 2 km) further from the origin
    expect(b.p[0]![0] - a.p[0]![0]).toBeLessThan(-1500);
    expect(Math.hypot(b.p[1]![0] - b.p[0]![0] - (a.p[1]![0] - a.p[0]![0]), b.p[1]![1] - b.p[0]![1] - (a.p[1]![1] - a.p[0]![1]))).toBeLessThan(0.1);
  });
  describe('solved once', () => {
    it('is taken from the cache the next time, for any origin, the same as solved afresh', () => {
      forgetSolved();
      const first = solveBridges(samples, origin, groundAt);
      // the ground is never asked for again: a ground that fails would show it
      const cached = solveBridges(shuffled(samples, 4), [origin[0] + 0.03, origin[1] + 0.02], () => () => { throw new Error('solved again'); });
      expect(cached.pieces).toHaveLength(first.pieces.length);
      expect(new Set(cached.pieces.map((pc) => pc.z.join()))).toEqual(new Set(first.pieces.map((pc) => pc.z.join())));
      forgetSolved();
    });
    it('is not kept when the ground of the build was not complete', () => {
      forgetSolved();
      solveBridges(samples, origin, groundAt, false);
      expect(() => solveBridges(samples, origin, () => () => { throw new Error('solved again'); })).toThrow('solved again');
      forgetSolved();
    });
    it('is solved again when it is another bridge (the key follows what goes into the solution)', () => {
      forgetSolved();
      solveBridges(samples, origin, groundAt);
      const wider = samples.map((b, i) => (i === 0 ? { ...b, widthM: b.widthM + 1 } : b));
      expect(() => solveBridges(wider, origin, () => () => { throw new Error('solved again'); })).toThrow('solved again');
      forgetSolved();
    });
  });
});

/** the mesh of the Liebknechtbrücke as the build before the hint tiles made it (a hash of its positions, colours, normals and ground): without hints it must stay. Pinned again for Phase 4a, which builds volumes only (the road is a line of the map): d4221af643ec3551 before; and for Phase 5 (the slab's top, the underside and the piers have their own colours): e625207e3cc443c7 before; and for the ground without the bridge (SOLVER_VERSION 3): 855b38ee41e3b935 before; margins up to 20 m: ce18845655a2527a before; and for the mean of the two banks (SOLVER_VERSION 4): f3526b1ce5762018 before; and for the mean of both sides per margin, then the minimum: 107888e4d355c649 before; and for abutments that take the height of the road beyond them (SOLVER_VERSION 5: the footways met the banks 3 m under the road): cf00ed8f77aa3acd before; and for ends that lie on another deck (SOLVER_VERSION 6: a footway tagged a layer higher stood 5 m over the sidewalk it runs onto): 6376c9649c10b451 before; and for wider default road widths (the oneway main road deck of 8.6 m is 10.4 m): ad61a70d60367a9e before. */
const MESH_BEFORE_HINTS = '490da1a5d3e438e5';

describe('the Liebknechtbrücke solved with the hint tiles', () => {
  const hinted = () => liebknechtSamples(true);
  const origin = LIEBKNECHT;

  it('has the hints (the outline of the structure, its structure) on the pieces', () => {
    expect(hinted().filter((b) => b.hints?.outline?.id === 'w339201206').length).toBeGreaterThanOrEqual(4);
    expect(hinted().every((b) => !b.hints || b.hints.structure === 'beam')).toBe(true);
    expect(bridgeGroups(hinted())).toHaveLength(1);
  });
  it('is the mesh it was before without hints: nothing of the base map\'s decks changes where the hint tiles say nothing', () => {
    expect(meshHash(liebknechtScene(samples, groundAt))).toBe(MESH_BEFORE_HINTS);
    // pieces with a `hints` field that holds nothing the solver uses (only structure) build the same deck
    const onlyLooks = samples.map((b) => ({ ...b, hints: { structure: 'beam' } }));
    expect(meshHash(liebknechtScene(onlyLooks, groundAt))).toBe(MESH_BEFORE_HINTS);
  });
  it('carries the structure and the outline through to the solved data', () => {
    const { pieces } = solveBridges(hinted(), origin, groundAt, false);
    expect(pieces.filter((pc) => pc.structure === 'beam').length).toBeGreaterThanOrEqual(4);
    expect(pieces.filter((pc) => pc.outline?.length).length).toBeGreaterThanOrEqual(4);
  });
  describe('whatever order the pieces come in', () => {
    const reference = () => solveAll(hinted(), groundAt, origin);
    for (const seed of [1, 2, 3]) it(`shuffled ${seed}`, () => expectSame(reference(), solveAll(shuffled(hinted(), seed), groundAt, origin)));
    it('the same mesh to the last bit', () => {
      forgetSolved();
      const ref = meshHash(liebknechtScene(hinted(), groundAt));
      for (const seed of [1, 2, 3, 4]) { forgetSolved(); expect(meshHash(liebknechtScene(shuffled(hinted(), seed), groundAt))).toBe(ref); }
      expect(meshHash(liebknechtScene(hinted().reverse(), groundAt))).toBe(ref);
    });
  });
  describe('wherever the origin is', () => {
    const reference = () => solveAll(hinted(), groundAt, origin);
    it('1 km north', () => expectSame(reference(), solveAll(hinted(), groundAt, [origin[0], origin[1] + 0.009])));
    it('4 km away', () => expectSame(reference(), solveAll(hinted(), groundAt, [origin[0] + 0.03, origin[1] + 0.02])));
  });
  describe('solved once', () => {
    it('is solved again for the same bridge with other hints (the hints are in the key)', () => {
      forgetSolved();
      solveBridges(hinted(), origin, groundAt);
      expect(() => solveBridges(samples, origin, () => () => { throw new Error('solved again'); })).toThrow('solved again');
      expect(() => solveBridges(hinted().map((b, i) => (i === 0 ? { ...b, hints: { ...b.hints, clearance: 40 } } : b)), origin, () => () => { throw new Error('solved again'); })).toThrow('solved again');
      // the very same hints: from the cache
      expect(solveBridges(shuffled(hinted(), 5), origin, () => () => { throw new Error('solved again'); }).pieces).toHaveLength(hinted().length);
      forgetSolved();
    });
  });
  it('a clearance hint raises the deck where it is told: the middle of the bridge stands that high over the Spree', () => {
    forgetSolved();
    const plain = solveBridges(samples, origin, groundAt, false).pieces;
    const asked = solveBridges(samples.map((b) => (b.kind === 'road' ? { ...b, hints: { clearance: 12 } } : b)), origin, groundAt, false).pieces;
    const road = (list: typeof plain) => list.filter((pc) => pc.b.kind === 'road').map((pc) => { const m = pc.p.length >> 1; return pc.z[m]! - pc.ground[m]!; });
    expect(Math.min(...road(plain))).toBeLessThan(12 + 1.4);
    expect(Math.min(...road(asked))).toBeGreaterThanOrEqual(12 + 1.4 - 0.5);
    forgetSolved();
  });
});

describe('the forms of bridges (Phase 5)', () => {
  const asForm = (structure: string) => samples.map((b) => ({ ...b, hints: { structure } }));
  const scene = (items: BridgeSample[], forms: boolean) => liebknechtScene(items, groundAt, LIEBKNECHT, forms);
  it('are off by default and below the zoom: the mesh is that of a beam, whatever the structure says', () => {
    for (const f of ['arch', 'truss', 'suspension', 'cable-stayed']) expect(meshHash(scene(asForm(f), false))).toBe(MESH_BEFORE_HINTS);
  });
  it('are the same mesh to the last bit whatever order the pieces come in and wherever they are solved', () => {
    for (const f of ['arch', 'truss', 'suspension', 'cable-stayed']) {
      forgetSolved();
      const ref = meshHash(scene(asForm(f), true));
      for (const seed of [1, 2]) { forgetSolved(); expect(meshHash(scene(shuffled(asForm(f), seed), true))).toBe(ref); }
    }
  });
  it('add something to the deck (a truss, a pylon with cables)', () => {
    forgetSolved();
    const beam = liebknechtScene(samples, groundAt, LIEBKNECHT, true);
    for (const f of ['truss', 'suspension']) {
      forgetSolved();
      expect(scene(asForm(f), true).structures.pos.length).toBeGreaterThan(beam.structures.pos.length);
    }
  });
});
