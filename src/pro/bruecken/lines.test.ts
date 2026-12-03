import { beforeAll, describe, expect, it } from 'vitest';
import type { BridgeSample } from '../../ext/types';
import { buildDeck, DEFAULT_PALETTE as C, densify, type XY } from './deck';
import { deckLines, levelOfLayer, pieceRun, type Tail } from './lines';
import { forgetSolved, localFrame, solveBridges, type GroundAt } from './scene';
import { fixtureGround, liebknechtSamples, liebknechtScene, LIEBKNECHT } from './testkit';

let groundAt: GroundAt;
let samples: BridgeSample[];
beforeAll(async () => { groundAt = await fixtureGround(); samples = liebknechtSamples(); forgetSolved(); });

describe('pieceRun: the ramps and the deck are one line', () => {
  const pc = { p: [[0, 0], [10, 0]] as XY[], z: [20, 20.5] };
  const out: Tail = { end: 1, p: [[10, 0], [14, 0], [18, 0]], z: [20.5, 20.26, 20.02] };
  const inn: Tail = { end: 0, p: [[0, 0], [-4, 0], [-8, 0]], z: [20, 19.76, 19.52] };

  it('runs from the foot of the first ramp over the deck to the foot of the last, the joint not there twice, the height unbroken', () => {
    const run = pieceRun(pc, [inn, out]);
    expect(run.p).toEqual([[-8, 0], [-4, 0], [0, 0], [10, 0], [14, 0], [18, 0]]);
    expect(run.z).toEqual([19.52, 19.76, 20, 20.5, 20.26, 20.02]);
  });
  it('keeps a ramp whose first point is a little off the deck end (the road starts beside it)', () => {
    const run = pieceRun(pc, [{ end: 1, p: [[10.8, 0], [14, 0]], z: [20.5, 20.3] }]);
    expect(run.p).toHaveLength(4);
    expect(run.z[2]).toBe(20.5);
  });
  it('is the deck alone without ramps', () => {
    expect(pieceRun(pc, [])).toEqual({ p: pc.p, z: pc.z });
  });
});

describe('levelOfLayer', () => {
  it('is the level of the road tiles: 1 on a bridge, 2 over a bridge', () => {
    expect([0, 1, 2, 3, 5].map(levelOfLayer)).toEqual([1, 1, 2, 2, 2]);
  });
});

/** the vertices of a line with their heights */
const pointsOf = (l: { line: [number, number][]; z: number[] }) => l.line.map(([lng, lat], i) => ({ lng, lat, z: l.z[i]! }));

describe('the lines of the Liebknechtbrücke', () => {
  const scene = () => liebknechtScene(samples, groundAt);

  it('has a line for every road and footway piece, in the groups of the build', () => {
    const { lines, groups } = scene().lines;
    expect(lines).toHaveLength(samples.filter((b) => b.kind !== 'rail').length);
    expect(groups).toEqual([...new Set(samples.map((b) => b.group))].sort());
    for (const l of lines) { expect(groups).toContain(l.group); expect(['road', 'path']).toContain(l.kind); expect(l.width).toBeGreaterThan(0); }
  });
  it('has a height for every vertex, the vertices on the 1e-7 degree grid of the profile', () => {
    for (const l of scene().lines.lines) {
      expect(l.z).toHaveLength(l.line.length);
      for (const [i, [lng, lat]] of l.line.entries()) {
        expect(Number.isFinite(l.z[i]!)).toBe(true);
        expect(Math.abs(lng * 1e7 - Math.round(lng * 1e7))).toBeLessThan(1e-3);
        expect(Math.abs(lat * 1e7 - Math.round(lat * 1e7))).toBeLessThan(1e-3);
      }
    }
  });
  it('is at the height of the solved deck (to a decimetre) in the same place', () => {
    const solved = solveBridges(samples, LIEBKNECHT, groundAt, false).pieces;
    const { fromLocal } = localFrame(LIEBKNECHT);
    const { lines } = scene().lines;
    for (const pc of solved) {
      if (pc.b.kind === 'rail') continue;
      const l = lines.find((x) => x.id === pc.b.id)!;
      const pts = pointsOf(l);
      const mid = pc.p[Math.floor(pc.p.length / 2)]!, [lng, lat] = fromLocal(mid);
      const near = pts.reduce((a, p) => (Math.hypot(p.lng - lng, p.lat - lat) < Math.hypot(a.lng - lng, a.lat - lat) ? p : a));
      expect(Math.abs(near.z - pc.z[Math.floor(pc.p.length / 2)]!)).toBeLessThan(0.11);
    }
  });
  it('has no jump where a ramp meets the deck: the height just beside each deck end is the deck\'s, less what the ramp\'s grade takes', () => {
    const solved = solveBridges(samples, LIEBKNECHT, groundAt, false).pieces;
    const { fromLocal } = localFrame(LIEBKNECHT);
    const { lines } = scene().lines;
    let joints = 0;
    // a link between two decks that differ by more than a ramp can bridge steps (the solver's, as the ramp's mesh did before): counted, not hidden
    const steep: string[] = [];
    for (const pc of solved) {
      const pts = pointsOf(lines.find((x) => x.id === pc.b.id)!);
      for (const end of [0, pc.p.length - 1]) {
        const [lng, lat] = fromLocal(pc.p[end]!);
        const at = pts.findIndex((p) => Math.hypot((p.lng - lng) * 68_500, (p.lat - lat) * 111_200) < 0.05);
        expect(at).toBeGreaterThanOrEqual(0);
        // the deck's end is at the deck's height
        expect(Math.abs(pts[at]!.z - pc.z[end]!)).toBeLessThan(0.06);
        for (const k of [at - 1, at + 1]) {
          if (k < 0 || k >= pts.length) continue;
          const d = Math.hypot((pts[k]!.lng - pts[at]!.lng) * 68_500, (pts[k]!.lat - pts[at]!.lat) * 111_200);
          if (Math.abs(pts[k]!.z - pts[at]!.z) > 0.1 * d + 0.15) steep.push(`${pc.b.id} end ${end}`);
        }
        joints++;
      }
    }
    expect(steep.length).toBeLessThanOrEqual(2);
    expect(joints).toBeGreaterThan(4);
  });
  it('says nothing for a railway: its ballast and track stay on the stage', () => {
    const rail = samples.map((b, i) => (i === 0 ? { ...b, kind: 'rail' as const } : b));
    expect(liebknechtScene(rail, groundAt).lines.lines.some((l) => l.id === samples[0]!.id)).toBe(false);
  });
  it('is the same lines whatever the order of the pieces', () => {
    const a = scene().lines.lines.map((l) => `${l.id}|${JSON.stringify(l.line)}|${l.z.map((z) => z.toFixed(2))}`).sort();
    const b = liebknechtScene(samples.slice().reverse(), groundAt).lines.lines.map((l) => `${l.id}|${JSON.stringify(l.line)}|${l.z.map((z) => z.toFixed(2))}`).sort();
    expect(b).toEqual(a);
  });
});

describe('what the stage builds of a deck now (volumes only)', () => {
  const run = (o: object = {}) => {
    const { p, s } = densify([[0, 0], [90, 0]] as XY[]);
    return buildDeck({ p, s, top: p.map(() => 10), ground: p.map(() => 0), width: 9, kind: 'road', mid: 'a', ...o });
  };
  /** the colours (one per vertex) of a mesh that are those of the given palette entry */
  const uses = (m: { col: Float32Array }, c: readonly number[]) => { for (let i = 0; i < m.col.length; i += 3) if (Math.abs(m.col[i]! - c[0]!) + Math.abs(m.col[i + 1]! - c[1]!) + Math.abs(m.col[i + 2]! - c[2]!) < 1e-6) return true; return false; };

  it('has asphalt, kerb and centre line when the deck draws its own surface', () => {
    const m = run()!;
    expect(uses(m, C.road) && uses(m, C.kerb) && uses(m, C.mark)).toBe(true);
  });
  it('has none of them with the lines of the map: a slab of concrete is under the road line instead, a little lower than the surface', () => {
    const m = run({ lines: true })!;
    expect(uses(m, C.road) || uses(m, C.kerb) || uses(m, C.mark) || uses(m, C.path)).toBe(false);
    expect(uses(m, C.slab)).toBe(true);
    // no surface lies at the height the line is drawn at
    const tops = new Set<number>();
    for (let i = 2; i < m.pos.length; i += 3) tops.add(Math.round(m.pos[i]! * 100) / 100);
    expect(tops.has(9.9)).toBe(true);
    expect(run()!.pos.length).toBeGreaterThan(m.pos.length);
  });
  it('a ramp is its walls only: no top at all', () => {
    const m = run({ lines: true, solid: true, top: densify([[0, 0], [90, 0]] as XY[]).p.map(() => 3) })!;
    const flat = new Set<number>();
    for (let i = 0; i < m.pos.length; i += 9) { const z = [m.pos[i + 2]!, m.pos[i + 5]!, m.pos[i + 8]!]; if (z.every((v) => v === z[0])) flat.add(Math.round(z[0]! * 100) / 100); }
    // no horizontal triangle at the height of the road : the walls are the ramp
    expect(flat.has(3)).toBe(false);
    expect(flat.has(2.9)).toBe(false);
  });
  it('keeps what is a volume: piers, and builds no parapet', () => {
    const m = run({ lines: true, h: 30, piers: [45], top: densify([[0, 0], [90, 0]] as XY[]).p.map(() => 30) })!;
    expect(m.piers).toBe(1);
    // parapets are gone (user's decision of 2026-12-03): nothing stands above the top of the deck
    let max = -Infinity;
    for (let i = 2; i < m.pos.length; i += 3) max = Math.max(max, m.pos[i]!);
    expect(max).toBeLessThanOrEqual(30 + 1e-3);
    expect(uses(m, C.pier)).toBe(true);
  });
  it('a railway keeps its ballast and track', () => {
    const m = run({ lines: true, kind: 'rail' })!;
    expect(uses(m, C.ballast) && uses(m, C.rail)).toBe(true);
  });
  it('the Liebknechtbrücke scene has fewer triangles than the deck with its own surfaces, and no streets mesh without a network', () => {
    const scene = liebknechtScene(samples, groundAt);
    expect(scene.streets.pos.length).toBe(0);
    expect(scene.structures.pos.length / 9).toBeLessThan(3580);
  });
});

describe('deckLines', () => {
  it('drops points that fall on the same place of the grid, keeping the higher surface', () => {
    const pc = { b: { id: 'x', group: 'g', kind: 'road', widthM: 7, layer: 1, mid: '' }, p: [[0, 0], [0.001, 0], [10, 0]] as XY[], z: [20, 21, 22] };
    const r = deckLines([pc as never], new Map(), (p) => [13.4 + p[0] / 68_500, 52.5 + p[1] / 111_200]);
    expect(r.lines[0]!.line).toHaveLength(2);
    expect(r.lines[0]!.z[0]).toBe(21);
  });
  it('carries a cycle way through (the deck draws it in the cycle colour), and nothing for a footway or a road', () => {
    const pc = (kind: string, cycle?: boolean) => ({ b: { id: kind + cycle, group: 'g', kind, widthM: 3, layer: 1, mid: '', ...(cycle ? { cycle } : {}) }, p: [[0, 0], [10, 0]] as XY[], z: [20, 21] });
    const r = deckLines([pc('path', true), pc('path'), pc('road', true)] as never[], new Map(), (p) => [13.4 + p[0] / 68_500, 52.5 + p[1] / 111_200]);
    expect(r.lines.map((l) => l.cycle)).toEqual([true, undefined, undefined]);
  });
});
