// The wall pieces of a place: every edge of a room outline, wall way or floor edge is a rectangle of its own, extended by half its thickness
// at both ends so that corners close; an edge shared by two rooms is taken once; a door node opens the edges it lies on. `levels.ts` merges the
// whole rectangles of a level into one shape and then cuts the openings; the rectangles already cut apart are the fallback. Pure, local metres.
import type { XY } from '../../render/roadgeom';
import { edgeRect } from './geometry';
import { DOOR_REACH_M, WALL_OUTER_M } from './measures';

export interface WallSource {
  /** the line; a ring repeats its first point */
  points: readonly XY[];
  levels: readonly number[];
  thickness: number;
  /** the edge of a floor: doors without a level are its entrances on the ground floor only */
  outline: boolean;
}
export interface Door {
  at: XY;
  width: number;
  /** empty: the node names no level */
  levels: readonly number[];
}
export interface LevelWalls {
  /** the whole rectangles (closed rings) */
  full: XY[][];
  /** the openings of the doors: wide enough to cut through any wall on their edge */
  gaps: XY[][];
  /** the rectangles with the openings taken out */
  pieces: XY[][];
}
export interface Walls {
  byLevel: Map<number, LevelWalls>;
  /** indices of the doors that cut at least one wall */
  doorsUsed: Set<number>;
}

const MIN_PIECE_M = 0.05;
const GAP_HALF_M = WALL_OUTER_M / 2 + 0.1;
/** endpoints this close are the same vertex (an OSM node shared by two ways) */
const key = (p: XY) => `${Math.round(p[0] * 100)},${Math.round(p[1] * 100)}`;
const edgeKey = (a: XY, b: XY) => { const x = key(a), y = key(b); return x < y ? `${x}|${y}` : `${y}|${x}`; };

const applies = (door: Door, level: number, outline: boolean) => (door.levels.length ? door.levels.includes(level) : !outline || level === 0);

/** Along an edge of length `len` extended by `ext`: the doors' openings and the stretches that stay, metres from a. */
function stretches(a: XY, u: XY, len: number, ext: number, doors: readonly (readonly [Door, number])[]) {
  const gaps: [number, number][] = [], used: number[] = [];
  for (const [door, index] of doors) {
    const dx = door.at[0] - a[0], dy = door.at[1] - a[1];
    const t = Math.max(0, Math.min(len, dx * u[0] + dy * u[1]));
    if (Math.hypot(dx - u[0] * t, dy - u[1] * t) > DOOR_REACH_M) continue;
    gaps.push([t - door.width / 2, t + door.width / 2]);
    used.push(index);
  }
  gaps.sort((x, y) => x[0] - y[0]);
  const keep: [number, number][] = [];
  let from = -ext;
  const add = (s: number, e: number) => {
    // a stretch that is only the extension past an end (the door took the rest) would stand alone in the doorway
    if (e - s > MIN_PIECE_M && Math.min(e, len) - Math.max(s, 0) > MIN_PIECE_M) keep.push([s, e]);
  };
  for (const [s, e] of gaps) {
    if (s > from) add(from, Math.min(s, len + ext));
    from = Math.max(from, e);
  }
  if (from < len + ext) add(from, len + ext);
  return { gaps, keep, used };
}

export function buildWalls(sources: readonly WallSource[], doors: readonly Door[]): Walls {
  const byLevel = new Map<number, LevelWalls>(), doorsUsed = new Set<number>();
  const seen = new Set<string>();
  // the thicker wall first: of an edge shared between a floor edge and a room the thick one stays
  const ordered = [...sources].sort((x, y) => y.thickness - x.thickness);
  const indexed = doors.map((d, i) => [d, i] as const);
  for (const src of ordered) {
    for (let i = 1; i < src.points.length; i++) {
      const a = src.points[i - 1]!, b = src.points[i]!;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < MIN_PIECE_M) continue;
      const u: XY = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
      const half = src.thickness / 2;
      const base = edgeKey(a, b);
      for (const level of src.levels) {
        const k = `${level}:${base}`;
        if (seen.has(k)) continue;
        seen.add(k);
        const { gaps, keep, used } = stretches(a, u, len, half, indexed.filter(([d]) => applies(d, level, src.outline)));
        for (const j of used) doorsUsed.add(j);
        let list = byLevel.get(level);
        if (!list) byLevel.set(level, (list = { full: [], gaps: [], pieces: [] }));
        list.full.push(edgeRect(a, u, -half, len + half, half));
        for (const [s, e] of gaps) list.gaps.push(edgeRect(a, u, s, e, GAP_HALF_M));
        for (const [s, e] of keep) list.pieces.push(edgeRect(a, u, s, e, half));
      }
    }
  }
  return { byLevel, doorsUsed };
}
