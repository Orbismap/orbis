// The height profile of a line as the MapLibre fork reads it (`line-elevation-profile`, `symbol-elevation-profile`; node_modules/maplibre-gl/src/data/bucket/line_elevation.ts):
//   profile = run (";" run)*          a run is a stretch of the line off the ground; outside the runs the line lies on the terrain
//   run     = ["~"] triple ("," triple)*   "~": heights are above the terrain under the point, else above sea level in the terrain's datum
//   triple  = lng, lat, height        three integers; the first of a run gives longitude and latitude in 1e-7 degrees, every later one the CHANGE of
//                                     both from the point before (so a drift of rounding cannot build up); the height is always the point's own, in decimetres
// A run has at least two points and the points lie on the line in its direction (a point further than a few metres from the line is dropped by the map).
// Shared by the extension (which writes profiles) and the base (which cuts profiles for labels and reads them back in tests): neither imports the other.

/** a point of a run: degrees and metres */
export interface ProfilePoint { lng: number; lat: number; z: number }
/** a stretch of the line with heights; `relative`: above the terrain */
export interface ProfileRun { points: ProfilePoint[]; relative?: boolean }

/** degrees to the grid of the format */
export const toGrid = (deg: number) => Math.round(deg * 1e7);
/** the grid back to degrees */
export const fromGrid = (n: number) => n * 1e-7;

/** The profile text of runs; runs of fewer than two points are left out (the map ignores them). */
export function encodeProfile(runs: readonly ProfileRun[]): string {
  const out: string[] = [];
  for (const run of runs) {
    if (run.points.length < 2) continue;
    let lng = 0, lat = 0;
    const triples = run.points.map((p, i) => {
      // the differences of the grid values themselves: the decoder adds integers
      const [x, y] = [toGrid(p.lng), toGrid(p.lat)];
      const t = i === 0 ? [x, y] : [x - lng, y - lat];
      lng = x; lat = y;
      return `${t[0]},${t[1]},${Math.round(p.z * 10)}`;
    });
    out.push((run.relative ? '~' : '') + triples.join(','));
  }
  return out.join(';');
}

/** The runs of a profile text, as the map reads it (the inverse of `encodeProfile`, to the grid and to decimetres). */
export function decodeProfile(text: string): ProfileRun[] {
  const runs: ProfileRun[] = [];
  if (!text) return runs;
  for (const part of text.split(';')) {
    const relative = part.startsWith('~');
    const v = (relative ? part.slice(1) : part).split(',').map(Number);
    if (v.length < 6 || v.length % 3 !== 0 || v.some((n) => !Number.isFinite(n))) continue;
    const points: ProfilePoint[] = [];
    let lng = 0, lat = 0;
    for (let i = 0; i < v.length; i += 3) {
      lng += v[i]!; lat += v[i + 1]!;
      points.push({ lng: fromGrid(lng), lat: fromGrid(lat), z: v[i + 2]! / 10 });
    }
    runs.push({ points, relative });
  }
  return runs;
}

/** The profile of one line: one run of its vertices (`line`, [lng, lat]) with their heights (`z`, m above sea level); null for a line of fewer than two vertices. */
export function lineProfile(line: readonly (readonly [number, number])[], z: readonly number[]): string | null {
  if (line.length < 2 || z.length !== line.length) return null;
  return encodeProfile([{ points: line.map(([lng, lat], i) => ({ lng, lat, z: z[i]! })) }]);
}

/**
 * The height of a profile at a place: the run nearest to it (within `reach` metres), interpolated along its segments; undefined where no run passes.
 * Used to cut the profile of a label from that of the road it stands on.
 */
export function profileHeightAt(runs: readonly ProfileRun[], lng: number, lat: number, reach: number): number | undefined {
  const kx = 111_200 * Math.cos((lat * Math.PI) / 180), ky = 111_200;
  let best: { z: number; d: number } | undefined;
  for (const run of runs) {
    for (let i = 1; i < run.points.length; i++) {
      const a = run.points[i - 1]!, b = run.points[i]!;
      const [ax, ay, bx, by] = [(a.lng - lng) * kx, (a.lat - lat) * ky, (b.lng - lng) * kx, (b.lat - lat) * ky];
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
      const d = Math.hypot(ax + dx * t, ay + dy * t);
      const z = a.z + (b.z - a.z) * t;
      if (d > reach) continue;
      // the nearest run; of two about as near (decks one over the other) the higher
      if (!best || d < best.d - 0.5) best = { z, d };
      else if (d <= best.d + 0.5 && z > best.z) best = { z, d: Math.min(d, best.d) };
    }
  }
  return best?.z;
}
