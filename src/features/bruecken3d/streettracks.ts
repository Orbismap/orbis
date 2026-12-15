// Tram tracks on road bridges. The base map has a tram track as a line of its own, on a bridge with `brunnel=bridge` like the road it runs in. A deck
// with a track bed built for it would lie on the road's deck and cover the carriageway. So the stretches of a track that lie on a road deck are cut
// out: the road's deck carries them. What is left (a bridge for trams only, a track on its own structure beside the road) gets its deck.
// Where a track is cut depends on nothing but the track and the roads right beside it, so it is the same whatever tiles are loaded.
import { frameAt } from './under';
import type { LngLat } from './chains';

/** a road deck: its line, half its width (m) and its layer */
export interface RoadDeck { line: readonly LngLat[]; half: number; layer: number }

/** a track whose axis is this near to a road deck's edge (m) is on it; further off, its bed covers no more than the kerb */
const EDGE_M = 1;
/** the track is looked at this far apart (m) */
const SAMPLE_M = 3;
/** a shorter stretch does not count (m): a road crossed at the height of the track, the end of a bridge way that is a little longer than the road's */
const MIN_STRETCH_M = 20;

/** whether a track of the base map may run in a street: trams, and the light rail that runs as one (Cologne, Stuttgart); never a railway or a subway */
export const isStreetTrack = (p: Record<string, unknown>) => p.class === 'transit' && (p.subclass === 'tram' || p.subclass === 'light_rail');

/** The stretches of a track that lie on none of the road decks: the line as it is when none of it does, nothing when all of it does. */
export function offRoad(line: readonly LngLat[], layer: number, roads: readonly RoadDeck[]): LngLat[][] {
  const decks = near(line, roads.filter((r) => r.layer === layer));
  if (!decks.length || line.length < 2) return [[...line]];

  // the line in short steps, each on a road or not (by its middle); a segment is divided the same way from both its ends
  const steps: { a: LngLat; b: LngLat; m: number; on: boolean; vertex: boolean }[] = [];
  for (let i = 1; i < line.length; i++) {
    const p = line[i - 1]!, q = line[i]!;
    const { kx, ky } = frameAt(p[1]);
    const len = Math.hypot((q[0] - p[0]) * kx, (q[1] - p[1]) * ky);
    const n = Math.max(1, Math.ceil(len / SAMPLE_M));
    const at = (t: number): LngLat => (t === 0 ? p : t === 1 ? q : [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    for (let k = 0; k < n; k++) steps.push({ a: at(k / n), b: at((k + 1) / n), m: len / n, on: decks.some((r) => onDeck(at((k + 0.5) / n), r)), vertex: k === n - 1 });
  }

  // runs of steps that are alike; a short one on a road between (or beside) long ones off it is off it too
  type Run = { on: boolean; m: number; steps: typeof steps };
  const runsOf = (of: readonly { on: boolean; m: number; steps: typeof steps }[]): Run[] => {
    const out: Run[] = [];
    for (const r of of) {
      const last = out[out.length - 1];
      if (last && last.on === r.on) { last.m += r.m; last.steps.push(...r.steps); } else out.push({ on: r.on, m: r.m, steps: [...r.steps] });
    }
    return out;
  };
  const runs = runsOf(steps.map((s) => ({ on: s.on, m: s.m, steps: [s] })));
  if (runs.length === 1) return runs[0]!.on ? [] : [[...line]];
  const long = (r?: Run) => !!r && !r.on && r.m >= MIN_STRETCH_M;
  const merged = runsOf(runs.map((r, i) => (r.on && r.m < MIN_STRETCH_M && (long(runs[i - 1]) || long(runs[i + 1])) ? { ...r, on: false } : r)));
  if (merged.length === 1 && !merged[0]!.on) return [[...line]];
  return merged.filter(long).map((r) => [r.steps[0]!.a, ...r.steps.filter((s, i) => s.vertex || i === r.steps.length - 1).map((s) => s.b)]);
}

/** the decks whose box comes near the line's */
function near(line: readonly LngLat[], decks: readonly RoadDeck[]): RoadDeck[] {
  const box = (l: readonly LngLat[]) => [Math.min(...l.map((c) => c[0])), Math.min(...l.map((c) => c[1])), Math.max(...l.map((c) => c[0])), Math.max(...l.map((c) => c[1]))] as const;
  if (!line.length) return [];
  const a = box(line);
  const { kx, ky } = frameAt(line[0]![1]);
  return decks.filter((r) => {
    const b = box(r.line), px = (r.half + 2 * EDGE_M) / kx, py = (r.half + 2 * EDGE_M) / ky;
    return b[0] - px <= a[2] && b[2] + px >= a[0] && b[1] - py <= a[3] && b[3] + py >= a[1];
  });
}

function onDeck(p: LngLat, deck: RoadDeck): boolean {
  const { kx, ky } = frameAt(p[1]);
  const reach = deck.half + EDGE_M;
  for (let i = 1; i < deck.line.length; i++) {
    const ax = (deck.line[i - 1]![0] - p[0]) * kx, ay = (deck.line[i - 1]![1] - p[1]) * ky;
    const dx = (deck.line[i]![0] - p[0]) * kx - ax, dy = (deck.line[i]![1] - p[1]) * ky - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    if (Math.hypot(ax + dx * t, ay + dy * t) <= reach) return true;
  }
  return false;
}
