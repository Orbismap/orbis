// Base and Orbis Pro together (`.both.test.ts`: it reads the drawn terrain with the map's own `shapedAt`).
import { beforeAll, describe, expect, it } from 'vitest';
import type { BridgeSample, RoadNetSample } from './types';
import { shapedAt } from '../map/shape-dem';
import { DEFAULT_PALETTE } from '../pro/bruecken/deck';
import { buildScene, forgetSolved, localFrame, type GroundAt } from '../pro/bruecken/scene';
import { fixtureGround, liebknechtSamples, LIEBKNECHT } from '../pro/bruecken/testkit';
import { ROAD_TOP } from '../pro/bruecken/roads';

// The east end of the Liebknechtbrücke (fixtures): the road deck ends on a ridge of the ground, the ramp beyond it and the pad are shaped by the build. What the stage
// builds there must lie over the terrain that is DRAWN (the raw ground as the shapes change it), and be one surface to the ground street.
let groundAt: GroundAt;
let samples: BridgeSample[];
beforeAll(async () => { groundAt = await fixtureGround(); samples = liebknechtSamples(); forgetSolved(); });

describe('the east end of the Liebknechtbrücke', () => {
  it('has every surface point of the road over the drawn terrain, and no gap between the deck and the ground street', () => {
    const { fromLocal, toLocal } = localFrame(LIEBKNECHT);
    // the net: the ways of the road pieces as bridge ways at the piece's level (narrow, so that what is measured lies near the way's line), the ground streets that go on from their ends
    const net: RoadNetSample = { id: 'n', roads: samples.filter((b) => b.kind === 'road').map((b) => ({ line: b.line, cls: 'primary', width: 0.4, mid: '' as const, level: Math.min(2, b.layer), path: false, bridge: true })).concat(samples.filter((b) => b.kind === 'road').flatMap((b) => b.approach.filter((a): a is [number, number][] => !!a && a.length >= 2).map((a) => ({ line: a, cls: 'primary', width: 7.2, mid: '' as const, level: 0, path: false, bridge: false })))), marks: [], arrows: [], zebras: [] };
    const sc = buildScene({ items: samples, net, origin: LIEBKNECHT, pal: DEFAULT_PALETTE }, groundAt, false);
    const ground = groundAt(LIEBKNECHT);
    const target = toLocal([13.40276, 52.519]);
    const lines = samples.filter((b) => b.kind === 'road').map((b) => b.line.map((c) => toLocal(c)));
    const near = (x: number, y: number) => lines.some((l) => l.some((q, k) => k > 0 && (() => { const a = l[k - 1]!, dx = q[0] - a[0], dy = q[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t) < 1.1; })()));
    let worst = Infinity, n = 0;
    for (let i = 0; i < sc.streets.pos.length; i += 9) {
      // the corners of an upward triangle: the surface and the kerb
      if (sc.streets.nor[i + 2]! < 100) continue;
      const [x, y, z] = [sc.streets.pos[i]!, sc.streets.pos[i + 1]!, sc.streets.pos[i + 2]!];
      if (Math.hypot(x - target[0], y - target[1]) > 40) continue;
      if (!near(x, y)) continue;
      const [lng, lat] = fromLocal([x, y]);
      const drawn = shapedAt(sc.shapes, lng, lat, ground(x, y));
      worst = Math.min(worst, z - drawn);
      if (z - drawn < 0) console.log('LOW', x.toFixed(1), y.toFixed(1), 'z', z.toFixed(2), 'drawn', drawn.toFixed(2), 'raw', ground(x, y).toFixed(2));
      n++;
    }
    expect(n).toBeGreaterThan(20);
    // the surface is ROAD_TOP over the drawn terrain at least (the kerb, which these points include, a step lower: 0.05)
    expect(worst).toBeGreaterThanOrEqual(ROAD_TOP - 0.02 - 0.05);

    // one surface along the way: every metre of the road pieces' lines and of the ramps beyond their ends, near the end, lies on a built triangle (no gap)
    const tri = (px: number, py: number) => { for (let i = 0; i < sc.streets.pos.length; i += 9) { if (sc.streets.nor[i + 2]! < 100) continue; const a = [sc.streets.pos[i]!, sc.streets.pos[i + 1]!], b = [sc.streets.pos[i + 3]!, sc.streets.pos[i + 4]!], c = [sc.streets.pos[i + 6]!, sc.streets.pos[i + 7]!]; const d = (p: number[], q: number[]) => (px - q[0]!) * (p[1]! - q[1]!) - (p[0]! - q[0]!) * (py - q[1]!); const [d1, d2, d3] = [d(a, b), d(b, c), d(c, a)]; if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) return true; } return false; };
    const ways = [...samples.filter((b) => b.kind === 'road').map((b) => b.line), ...samples.filter((b) => b.kind === 'road').flatMap((b) => b.approach.filter((a): a is [number, number][] => !!a && a.length >= 2).map((a) => a))];
    let gaps = 0, checked = 0;
    for (const w of ways) {
      const l = w.map((c) => toLocal(c));
      for (let k = 1; k < l.length; k++) {
        const [a, q] = [l[k - 1]!, l[k]!], len = Math.hypot(q[0] - a[0], q[1] - a[1]);
        for (let d = 0; d < len; d += 1) {
          const x = a[0] + ((q[0] - a[0]) * d) / len, y = a[1] + ((q[1] - a[1]) * d) / len;
          if (Math.hypot(x - target[0], y - target[1]) > 25) continue;
          checked++;
          if (!tri(x, y)) gaps++;
        }
      }
    }
    expect(checked).toBeGreaterThan(10);
    expect(gaps).toBe(0);
  });
});
