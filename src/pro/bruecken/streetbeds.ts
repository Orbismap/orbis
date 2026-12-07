// A street's slab is level across and runs smoothly (`levelground.ts`). The terrain does not: here and there it rises above the kerb and would be drawn over
// the street, or falls away under it. So the terrain under every street is brought to it: lowered everywhere (a late `dig` of `shapes.ts`, after all that
// raises: the map's tiles are finer than the heights read here, so nothing is left to a test), and raised where it lies well under it (a `bed`).
// Pure functions in local metres (x east, y north, z up); no three.js, no map.
import type { XY } from './deck';
import { KERB_W, PATH_TOP, ROAD_TOP } from './roads';
import { BED_DROP_M, type ShapeSink } from './shapes';

/** a street on the ground as it was built: its line, the top of its surface, which points a ramp or deck carries, which ends run into a mouth */
export interface GroundStreet { p: readonly XY[]; top: readonly number[]; carried: readonly boolean[]; mouth: readonly [boolean, boolean]; width: number; path: boolean }

/** the terrain is lowered this far under the ground a street is built for (m): the drawn mesh runs straight between its points, a little over a hollow */
const CLEAR_M = 0.05;
/** ground further than this under the street is a pit or a river, not a rough place: it is not filled (m) */
const PIT_M = 2;
/** terrain further than this under the ground a street is built for is raised to it (m) */
const BELOW_M = 0.12;
/** a mouth's points are left alone: the hill over a tunnel stays (points) */
const MOUTH_POINTS = 3;
/** a shape takes at most this many points: it shapes nothing behind its first one, which on a long bent line would be part of the street itself */
const PIECE = 6;
/** one group per cell of this size (degrees), so that the same streets make the same groups whatever the view */
const CELL_LNG = 0.004;
const CELL_LAT = 0.0025;

/** the points a street lies on the ground itself: not carried by a ramp or deck, not in a tunnel's mouth */
const openPoints = (s: GroundStreet) => s.p.map((_, i) => !s.carried[i] && !(s.mouth[0] && i < MOUTH_POINTS) && !(s.mouth[1] && i >= s.p.length - MOUTH_POINTS));

/** the stretches [from, to] (indices) of the points that `take` says yes to, in pieces of at most PIECE points that share their ends */
function pieces(take: readonly boolean[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < take.length; i++) {
    if (!take[i]) continue;
    const from = i;
    while (take[i + 1]) i++;
    for (let a = from; a < i; a += PIECE - 2) {
      out.push([a, Math.min(i, a + PIECE - 1)]);
      if (a + PIECE - 1 >= i) break;
    }
  }
  return out;
}

/** the stretches where the terrain lies well under the street */
export function hollows(s: GroundStreet, ground: (x: number, y: number) => number): [number, number][] {
  const n = s.p.length;
  const base = s.path ? PATH_TOP : ROAD_TOP;
  const edge = s.width / 2 + (s.path ? 0 : KERB_W);
  const open = openPoints(s);
  const bad = s.p.map(() => false);
  for (let i = 0; i + 1 < n; i++) {
    if (!open[i] || !open[i + 1]) continue;
    const [a, b] = [s.p[i]!, s.p[i + 1]!];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l;
    const low = [0, 0.5, 1].some((t) => {
      const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
      const level = s.top[i]! + (s.top[i + 1]! - s.top[i]!) * t - base;
      return [0, edge, -edge].some((o) => { const h = ground(x + nx * o, y + ny * o); return h < level - BELOW_M && h > level - PIT_M; });
    });
    if (low) bad[i] = bad[i + 1] = true;
  }
  return pieces(bad);
}

/** Adds the digs and beds of all streets to the sink. Last in a build: the heights of what is built are read before, these shapes change none of them. `raw`: the ground without shapes. */
export function shapeStreets(sink: ShapeSink, streets: readonly GroundStreet[], ground: (x: number, y: number) => number, raw: (x: number, y: number) => number, fromLocal: (p: XY) => [number, number]): number {
  const found: { id: string; anchor: [number, number]; key: string; dig: boolean; p: XY[]; z: number[]; half: number }[] = [];
  for (const s of streets) {
    const base = s.path ? PATH_TOP : ROAD_TOP;
    for (const dig of [true, false]) for (const [a, b] of dig ? pieces(openPoints(s)) : hollows(s, ground)) {
      const p = s.p.slice(a, b + 1);
      const z = s.top.slice(a, b + 1).map((v) => v - base);
      const first = fromLocal(p[0]!), last = fromLocal(p[p.length - 1]!);
      const cx = Math.floor(first[0] / CELL_LNG), cy = Math.floor(first[1] / CELL_LAT);
      const key = `${dig},${[...first, ...last].map((v) => Math.round(v * 1e6)).join(',')}`;
      found.push({ id: `g:${cx},${cy}`, anchor: [cx * CELL_LNG, cy * CELL_LAT], key, dig, p, z, half: s.width / 2 + (s.path ? 0 : KERB_W) });
    }
  }
  // in a fixed order: the same streets give the same group, in whatever order the net names them
  found.sort((a, b) => (a.id + a.key < b.id + b.key ? -1 : 1));
  for (const f of found) {
    const unit = sink.unit(f.id, f.anchor);
    if (f.dig) unit.dig(f.p, f.z.map((v) => v - CLEAR_M), f.half, true);
    // a bed takes the height of a ramp's surface and goes BED_DROP_M under it
    else unit.bed(f.p, f.z.map((v) => v + BED_DROP_M), f.half, f.p.map(([x, y]) => raw(x, y)));
  }
  return found.length;
}
