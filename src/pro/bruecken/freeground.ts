// The ground under a bridge without the bridge. The elevation tiles the map and the solver read (Mapterhorn) contain the bridges themselves: along a deck
// the terrain climbs from the water or the street up to the deck's own height (a ridge, a dam). Read as it is, a bridge would have no clearance, no piers and
// no arch. The rule here, which the terrain shaping (`shapes.ts` `dig`) applies to the terrain as well so that what is drawn is what was solved:
//
//   For every point of the line, the ground is read beside the deck, on both sides at MARGINS_M (6 to 20 m: the ridge of a road with sidewalks is as wide as all of them) beyond its edge (the half width), where the model holds the
//   banks and not the bridge. At each margin the two sides are averaged (one side with ground: that one), and the lowest of those means over the margins is the ground under the deck
//   (a lower envelope: robust against a neighbouring deck, a ramp or a parapet showing up on one side at some of the margins, as it only lifts the mean of that margin). Averaging
//   the two sides at the SAME distance follows a slope across the bridge exactly (the high bank and the low bank average to the slope's height at the line; the minimum of both sides
//   would drag it down to the low bank, up to ~2 m too low, and `dig` would cut that into the terrain), while a valley or a river gives two low banks and so the low ground.
//   Never higher than the ground read at the line itself (only a ridge is taken out, a cutting or a street under the deck stays).
//   At a end where the deck rests on the ground (`grounded`) the effect fades out over END_FADE_M, so that the abutments and the ramps meet the real ground.
//   Only reads of the ground at fixed places in the piece's own frame go in: the same bridge gives the same numbers whatever the build's origin and order.
import type { XY } from './deck';

/** how far beyond the deck's edge the ground is read (m) */
export const MARGINS_M: readonly number[] = [6, 10, 14, 20];
/** at a grounded end the bridge-free ground returns to the ground itself over this long (m) */
export const END_FADE_M = 12;

const smooth = (t: number) => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };

/**
 * The ground of a piece without the bridge: `centre` (the ground read on the line) lowered to the lowest, over the margins, of the mean of both sides beside the deck, faded out toward grounded ends.
 * `n`: unit normal at every point, `s` the length along, `half` the deck's half width, `ground` reads the model in local metres (NaN where there is none).
 */
export function groundWithoutBridge(p: readonly XY[], n: readonly XY[], s: readonly number[], centre: readonly number[], half: number, ground: (x: number, y: number) => number, grounded: readonly [boolean, boolean]): number[] {
  const total = s[s.length - 1] ?? 0;
  return centre.map((c, i) => {
    let side = Infinity;
    for (const m of MARGINS_M) {
      let sum = 0, cnt = 0;
      for (const sg of [1, -1]) {
        const g = ground(p[i]![0] + n[i]![0] * sg * (half + m), p[i]![1] + n[i]![1] * sg * (half + m));
        if (Number.isFinite(g)) { sum += g; cnt++; }
      }
      if (cnt) side = Math.min(side, sum / cnt);
    }
    if (!(side < c)) return c;
    const toEnd = Math.min(grounded[0] ? s[i]! : Infinity, grounded[1] ? total - s[i]! : Infinity);
    const w = Number.isFinite(toEnd) ? smooth(toEnd / END_FADE_M) : 1;
    return c - (c - side) * w;
  });
}
