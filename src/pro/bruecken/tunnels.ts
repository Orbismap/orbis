// The road of a tunnel as a line with a height profile: from the portal, where it lies at the level of the cutting (Phase 3 shaped the terrain to it), under the
// terrain to the other portal. MapLibre draws it in its underground pass (the fork draws a stretch below the terrain without a depth test against the terrain, dimmed
// by the layer's own opacity); the stage builds the mouth (`deck.ts`, `buildPortal`). Pure: numbers in, numbers out.
import { GRADE, type Kind } from './profile';

/** the road stays this far under the (steady) terrain inside the hill (m) */
export const TUNNEL_COVER_M = 3;
/** the steepest a tunnel road runs: twice the open road's limit leaves room for the dive under the hill */
export const TUNNEL_GRADE: Record<Kind, number> = { road: GRADE.road * 2, path: GRADE.path * 2, rail: GRADE.rail * 2 };

/** where a tunnel comes up to the ground: its end (0 start, 1 end of the line) and the level of the road at the portal (the foot of the cutting) */
export interface PortalLevel { end: 0 | 1; level: number }

/**
 * The heights of a tunnel's road along its line (`s`: metres along it, `ground`: the terrain read steadily under it, `portals`: the ends that come up and the
 * level there).
 *
 * The road is at the cutting's level at a portal. Between two portals it runs straight from one level to the other (at most TUNNEL_GRADE: where the levels
 * differ more than that allows over the length, it runs as steeply as allowed from each); with one portal it holds the level. Inside the hill it is never higher than
 * TUNNEL_COVER_M under the terrain, and the cover grows from nothing at a portal over the length one grade needs to reach it, so the road at the portal is at the
 * cutting's level and no steeper than the grade from there on. The result is then made to hold the grade (it is only ever lowered, so the cover holds).
 */
export function tunnelProfile(s: readonly number[], ground: readonly number[], portals: readonly PortalLevel[], kind: Kind = 'road', grade = TUNNEL_GRADE[kind]): number[] {
  const n = s.length;
  if (!n) return [];
  const total = s[n - 1]!;
  const a = portals.find((p) => p.end === 0), b = portals.find((p) => p.end === 1);
  const ease = TUNNEL_COVER_M / grade;
  // the planned line: from level to level, or the level of the one portal held
  const plan = s.map((d) => {
    if (a && b) {
      const lin = a.level + ((b.level - a.level) * d) / (total || 1);
      const hi = Math.min(a.level + grade * d, b.level + grade * (total - d)), lo = Math.max(a.level - grade * d, b.level - grade * (total - d));
      return Math.min(hi, Math.max(lo, lin));
    }
    return (a ?? b)?.level ?? ground[0]! - TUNNEL_COVER_M;
  });
  // under the terrain by the cover, the cover growing from a portal on: at a portal the terrain may be no higher than the road (the cutting is as deep as the
  // road), so the road's own level counts as the ground near it
  const allowed = s.map((d, i) => {
    let g = ground[i]!, cover = TUNNEL_COVER_M;
    for (const p of [a, b]) {
      if (!p) continue;
      const from = p.end === 0 ? d : total - d;
      if (from < ease) g = Math.max(g, p.level);
      cover = Math.min(cover, TUNNEL_COVER_M * Math.min(1, from / ease));
    }
    return g - cover;
  });
  const z = plan.map((v, i) => Math.min(v, allowed[i]!));
  // the grade held, by lowering only: forwards and backwards
  for (let i = 1; i < n; i++) z[i] = Math.min(z[i]!, z[i - 1]! + grade * (s[i]! - s[i - 1]!));
  for (let i = n - 2; i >= 0; i--) z[i] = Math.min(z[i]!, z[i + 1]! + grade * (s[i + 1]! - s[i]!));
  return z;
}

// (The cutting's retaining walls were dropped: on the terrain the map draws, the 1:1.5 cut slope, they hold nothing back and would stand free above it.)
