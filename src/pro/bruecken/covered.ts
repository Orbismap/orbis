/** [west, south, east, north] in degrees */
export type Bounds = readonly [number, number, number, number];

/**
 * Is a bridge one that a 3D landmark model stands in for (Golden Gate Bridge)? Judged by the middle of its line: the approach viaducts outside the
 * model's footprint keep their decks, the span inside it does not get one on top of the model's own. Tunnels have no model.
 */
export function coveredByLandmark(b: { line: readonly (readonly [number, number])[]; tunnel: boolean }, landmarks: readonly Bounds[]): boolean {
  if (b.tunnel || !landmarks.length || !b.line.length) return false;
  const m = b.line[Math.floor(b.line.length / 2)]!;
  return landmarks.some(([w, s, e, n]) => m[0] >= w && m[0] <= e && m[1] >= s && m[1] <= n);
}
