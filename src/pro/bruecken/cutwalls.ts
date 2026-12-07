// The retaining walls of the cuttings before tunnel portals: on both sides of the road, from the cutting's floor up to the ground beside it, with a coping wide
// enough to cover the terrain's step (an elevation tile cannot stand upright: its edge runs over a pixel or two). A wall never stands over a street: under one
// it is a face only, well below the surface (a coping a few centimetres under a road flickers through it), where a lane leaves the cutting it ends.
// Pure: local metres (x east, y north, z up).
import type { Palette, Soup, XY } from './deck';
import { cutHeight, CUT_LEN_M } from './shapes';

/** a cutting as the walls need it: the portal, the heading into the tunnel, the floor's heights from the portal out, half the tunnel's width */
export interface Cutting { at: XY; into: XY; z: readonly number[]; half: number }

/** the face stands this far outside the tunnel's width, the coping reaches this far (m) */
const FACE_M = 0.3;
const COPING_M = 2.2;
/** the coping lies this far over the ground; the face ends this far under a street over it (m) */
const OVER_M = 0.08;
const UNDER_M = 0.2;
/** a wall lower than this is none (m) */
const LOW_M = 0.5;
/** sampled this often along the cutting (m); the faces reach this far under the floor and, outside, under the coping */
const STEP_M = 2;
const FOOT_M = 0.5;
const BACK_M = 1.2;

/** The walls of all cuttings into `out`. `ground`: the ground beside them, without the cuttings; `street`: the top of a street at a place, if there is one. */
export function buildCutWalls(out: Soup, cuts: readonly Cutting[], ground: (x: number, y: number) => number, street: (x: number, y: number) => number | undefined, pal: Palette): void {
  for (const c of cuts) for (const side of [1, -1]) {
    const nx = -c.into[1] * side, ny = c.into[0] * side;
    const at = (d: number, o: number): XY => [c.at[0] - c.into[0] * d + nx * o, c.at[1] - c.into[1] * d + ny * o];
    const inner = c.half + FACE_M, outer = c.half + COPING_M;
    const samples = Array.from({ length: Math.floor(CUT_LEN_M / STEP_M) + 1 }, (_, k) => {
      const d = k * STEP_M;
      const floor = cutHeight(c.z, d);
      const across = [inner, (inner + outer) / 2, outer].map((o) => at(d, o));
      let top = ground(...across[2]!) + OVER_M;
      let covered = false;
      for (const [x, y] of across) {
        const s = street(x, y);
        if (s !== undefined) { top = Math.min(top, s - UNDER_M); covered = true; }
        // the floor of a cutting beside this one: no wall stands in it
        for (const other of cuts) {
          if (other === c) continue;
          const dx = x - other.at[0], dy = y - other.at[1];
          const od = -(dx * other.into[0] + dy * other.into[1]);
          if (od >= 0 && od <= CUT_LEN_M && Math.abs(dx * other.into[1] - dy * other.into[0]) < other.half) top = Math.min(top, cutHeight(other.z, od));
        }
      }
      return { d, floor, top, covered, up: top - floor > LOW_M };
    });
    const point = (p: XY, z: number) => [p[0], p[1], z];
    /** the cross section of the wall at a sample, closing an end of it */
    const end = (s: (typeof samples)[number], dir: 1 | -1) =>
      out.quad(point(at(s.d, inner), s.floor - FOOT_M), point(at(s.d, outer), s.floor - FOOT_M), point(at(s.d, outer), s.top), point(at(s.d, inner), s.top), pal.wall, [-c.into[0] * dir, -c.into[1] * dir, 0]);
    /** the segment from sample `i` has a coping */
    const coped = (i: number) => [samples[i], samples[i + 1]].every((s) => s?.up && !s.covered);
    for (let i = 0; i + 1 < samples.length; i++) {
      const a = samples[i]!, b = samples[i + 1]!;
      if (!a.up || !b.up) continue;
      out.quad(point(at(a.d, inner), a.floor - FOOT_M), point(at(b.d, inner), b.floor - FOOT_M), point(at(b.d, inner), b.top), point(at(a.d, inner), a.top), pal.wall, [-nx, -ny, 0]);
      if (a.covered || b.covered) continue;
      out.quad(point(at(a.d, inner), a.top), point(at(b.d, inner), b.top), point(at(b.d, outer), b.top), point(at(a.d, outer), a.top), pal.concrete, [0, 0, 1]);
      out.quad(point(at(a.d, outer), a.top - BACK_M), point(at(b.d, outer), b.top - BACK_M), point(at(b.d, outer), b.top), point(at(a.d, outer), a.top), pal.wall, [nx, ny, 0]);
      if (!coped(i - 1)) end(a, -1);
      if (!coped(i + 1)) end(b, 1);
    }
  }
}
