// Tracks and platform edges of a venue. A track is a `railway` way with a level: its bed joins the floor of that level and is drawn with two
// rails. A platform edge rarely names a level; it takes that of the platform or track beside it. Pure, local metres.
import type { XY } from '../../render/roadgeom';
import { parseLevels } from './levels';
import { TRACK_CLIP_M } from './measures';
import type { OsmObject } from './osm';

export interface Track { line: XY[]; level: number }
export interface PlatformEdge { line: XY[]; level: number; ref: string }
type Box = readonly [number, number, number, number];

const RAILWAY = new Set(['rail', 'light_rail', 'subway', 'tram', 'narrow_gauge']);
export const isTrack = (o: OsmObject) => !!o.line && RAILWAY.has(String(o.tags.railway));
export const isPlatformEdge = (o: OsmObject) => !!o.line && o.tags.railway === 'platform_edge';

/** The parts of a line inside a box; `open` names the ends where a part was cut off (the line goes on there). */
export function clipLine(line: readonly XY[], box: Box): { line: XY[]; open: XY[] }[] {
  const out: { line: XY[]; open: XY[] }[] = [];
  let part: { line: XY[]; open: XY[] } | null = null;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!, b = line[i]!, d: XY = [b[0] - a[0], b[1] - a[1]];
    // Liang-Barsky
    let t0 = 0, t1 = 1;
    for (const [p, q] of [[-d[0], a[0] - box[0]], [d[0], box[2] - a[0]], [-d[1], a[1] - box[1]], [d[1], box[3] - a[1]]] as const) {
      if (p === 0) { if (q < 0) t1 = -1; }
      else if (p < 0) t0 = Math.max(t0, q / p);
      else t1 = Math.min(t1, q / p);
    }
    if (t0 >= t1) { part = null; continue; }
    const from: XY = t0 > 0 ? [a[0] + d[0] * t0, a[1] + d[1] * t0] : a;
    const to: XY = t1 < 1 ? [a[0] + d[0] * t1, a[1] + d[1] * t1] : b;
    if (!part || t0 > 0) out.push((part = { line: [from], open: t0 > 0 ? [from] : [] }));
    part.line.push(to);
    if (t1 < 1) { part.open.push(to); part = null; }
  }
  return out;
}

const toLine = (p: XY, line: readonly XY[]) => line.slice(1).reduce((best, b, i) => {
  const a = line[i]!, dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.min(best, Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t));
}, Infinity);
const middle = (line: readonly XY[]): XY => {
  const a = line[(line.length - 1) >> 1]!, b = line[line.length >> 1]!;
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
};

/** a platform edge lies on the rim of its platform, and its track within this of it */
const PLATFORM_REACH_M = 1.5;
const TRACK_REACH_M = 3;

export function edgeLevel(line: readonly XY[], platforms: readonly { rings: readonly (readonly XY[])[]; level: number }[], tracks: readonly Track[]): number | null {
  const at = middle(line);
  const nearest = <T>(list: readonly T[], distance: (t: T) => number, reach: number) => list.reduce<{ t?: T; d: number }>((best, t) => {
    const d = distance(t);
    return d < best.d ? { t, d } : best;
  }, { d: reach }).t;
  return nearest(platforms, (p) => Math.min(...p.rings.map((r) => toLine(at, r))), PLATFORM_REACH_M)?.level
    ?? nearest(tracks, (t) => toLine(at, t.line), TRACK_REACH_M)?.level ?? null;
}

const boxAround = (points: readonly XY[]): Box | null => points.length
  ? points.reduce<Box>((b, [x, y]) => [Math.min(b[0], x - TRACK_CLIP_M), Math.min(b[1], y - TRACK_CLIP_M), Math.max(b[2], x + TRACK_CLIP_M), Math.max(b[3], y + TRACK_CLIP_M)], [Infinity, Infinity, -Infinity, -Infinity])
  : null;

/** The tracks of every level, cut off a little beyond the areas of that level, and the ends where they run on. */
export function readTracks(objects: readonly OsmObject[], to: (p: readonly number[]) => XY, areaPoints: (level: number) => XY[]): { tracks: Track[]; mouths: { at: XY; level: number }[] } {
  const tracks: Track[] = [], mouths: { at: XY; level: number }[] = [];
  const boxes = new Map<number, Box | null>();
  for (const o of objects) {
    if (!isTrack(o)) continue;
    for (const level of parseLevels(o.tags.level)) {
      if (!boxes.has(level)) boxes.set(level, boxAround(areaPoints(level)));
      const box = boxes.get(level);
      if (!box) continue;
      for (const part of clipLine(o.line!.map(to), box)) {
        tracks.push({ line: part.line, level });
        mouths.push(...part.open.map((at) => ({ at, level })));
      }
    }
  }
  return { tracks, mouths };
}
