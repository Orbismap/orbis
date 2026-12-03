// Where a 3D deck stands, for the flat map: the basemap draws every bridge as a line on the ground, and where Orbis Pro stands a deck on it, that line
// steps aside (`map/flat-bridges.ts`, `layers/verkehr/strassenmarkierungen.ts`). It does that by place, not for all bridges: a bridge whose deck is
// not there (its tiles are still loading, it is too big, a tile failed) keeps its flat line. The place is a corridor around the line of each published
// bridge; MapLibre's `within` leaves out the features that lie in one.
import type { BridgeSample } from '../../ext/types';
import type { LngLat } from './chains';

/** the corridor reaches this far beyond the deck's edge (m): the simplified line is up to SIMPLIFY_M off the lines the tiles hold, and a deck widens over its area */
const MARGIN_M = 6;
/** the line is simplified to this (m) */
const SIMPLIFY_M = 2;
/** the corridor goes this far past the ends of the line (m): a flat line that ends there is inside */
const END_M = MARGIN_M;
/** the corridor at a corner is at most this much wider than at a straight (a sharp corner is cut) */
const MITER_LIMIT = 2.5;
/** most polygons: of more, the groups farthest from the middle are left out (their flat lines then show under the deck) */
export const MAX_POLYGONS = 2000;

/** GeoJSON `MultiPolygon` coordinates: polygons, each a list of rings of [lng, lat] */
export type MultiPolygon = number[][][][];

type XY = [number, number];

/** Douglas-Peucker: the points of a line that stay within `tol` of the line they are the simplification of */
function simplify(pts: readonly XY[], tol: number): XY[] {
  if (pts.length <= 2) return pts.slice();
  const keep = new Array<boolean>(pts.length).fill(false);
  keep[0] = keep[pts.length - 1] = true;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = pts[a]!, [bx, by] = pts[b]!;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    let far = -1, worst = tol;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i]!;
      const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
      const d = Math.hypot(px - ax - dx * t, py - ay - dy * t);
      if (d > worst) { worst = d; far = i; }
    }
    if (far >= 0) { keep[far] = true; stack.push([a, far], [far, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** The corridor around one bridge's line as a polygon (one ring, closed), or null for a line without length. */
export function corridor(line: readonly LngLat[], widthM: number): number[][][] | null {
  const kx = 111_320 * Math.cos((line[0]![1] * Math.PI) / 180), ky = 111_320;
  const [lng0, lat0] = line[0]!;
  const pts = simplify(line.map((c) => [(c[0] - lng0) * kx, (c[1] - lat0) * ky] as XY), SIMPLIFY_M).filter((p, i, a) => !i || Math.hypot(p[0] - a[i - 1]![0], p[1] - a[i - 1]![1]) > 1e-6);
  if (pts.length < 2) return null;
  const half = widthM / 2 + MARGIN_M;
  // the line goes a little on at both ends
  const dir = (a: XY, b: XY): XY => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  const [d0, d1] = [dir(pts[1]!, pts[0]!), dir(pts[pts.length - 2]!, pts[pts.length - 1]!)];
  pts[0] = [pts[0]![0] + d0[0] * END_M, pts[0]![1] + d0[1] * END_M];
  pts[pts.length - 1] = [pts[pts.length - 1]![0] + d1[0] * END_M, pts[pts.length - 1]![1] + d1[1] * END_M];
  const left: XY[] = [], right: XY[] = [];
  pts.forEach((p, i) => {
    const a = i ? dir(pts[i - 1]!, p) : dir(p, pts[1]!), b = i < pts.length - 1 ? dir(p, pts[i + 1]!) : a;
    // the normal of the corner: the sum of the two segments' normals, as long as makes the corridor `half` wide on both
    let nx = -(a[1] + b[1]), ny = a[0] + b[0];
    const l = Math.hypot(nx, ny) || 1;
    nx /= l; ny /= l;
    const cos = Math.max(1 / MITER_LIMIT, nx * -a[1] + ny * a[0]);
    const w = half / cos;
    left.push([p[0] + nx * w, p[1] + ny * w]);
    right.push([p[0] - nx * w, p[1] - ny * w]);
  });
  const ring = [...left, ...right.reverse()].map(([x, y]) => [lng0 + x / kx, lat0 + y / ky]);
  ring.push(ring[0]!);
  return [ring];
}

/**
 * The corridors of the decks that are published (tunnels have none): one polygon per piece, as `MultiPolygon` coordinates, or null for none. Of
 * more than MAX_POLYGONS the groups farthest from `centre` are left out.
 */
export function footprintOf(samples: readonly BridgeSample[], centre: readonly [number, number]): MultiPolygon | null {
  const bridges = samples.filter((b) => !b.tunnel);
  if (bridges.length > MAX_POLYGONS) {
    const k = Math.cos((centre[1] * Math.PI) / 180);
    const far = new Map<string, number>();
    for (const b of bridges) far.set(b.group, Math.min(far.get(b.group) ?? Infinity, ...b.line.map((c) => Math.hypot((c[0] - centre[0]) * k, c[1] - centre[1]))));
    bridges.sort((a, b) => far.get(a.group)! - far.get(b.group)! || (a.group < b.group ? -1 : a.group > b.group ? 1 : 0));
    bridges.length = MAX_POLYGONS;
  }
  const out = bridges.flatMap((b) => { const c = corridor(b.line, b.widthM); return c ? [c] : []; });
  return out.length ? out : null;
}

/** The corridors by bridge group (`BridgeSample.group`), tunnels left out: the flat copy of a group steps aside when that group's deck lines are drawn. */
export function footprintsByGroup(samples: readonly BridgeSample[]): Record<string, MultiPolygon> {
  const out: Record<string, MultiPolygon> = {};
  for (const b of samples) {
    if (b.tunnel) continue;
    const c = corridor(b.line, b.widthM);
    if (c) (out[b.group] ??= []).push(c);
  }
  return out;
}

/** The corridors of the tunnels by id (`BridgeSample.id`): the flat copy of a tunnel steps aside from zoom 15 once its line is drawn. */
export function footprintsOfTunnels(samples: readonly BridgeSample[]): Record<string, MultiPolygon> {
  const out: Record<string, MultiPolygon> = {};
  for (const b of samples) {
    if (!b.tunnel) continue;
    const c = corridor(b.line, b.widthM);
    if (c) out[b.id] = [c];
  }
  return out;
}
