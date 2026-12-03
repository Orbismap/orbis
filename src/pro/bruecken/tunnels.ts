// The road of a tunnel as a line with a height profile: from the portal, where it lies at the level of the cutting (Phase 3 shaped the terrain to it), under the
// terrain to the other portal. MapLibre draws it in its underground pass (the fork draws a stretch below the terrain without a depth test against the terrain, dimmed
// by the layer's own opacity); the stage builds the mouth (`deck.ts`, `buildPortal`). Pure: numbers in, numbers out.
import { GRADE, type Kind } from './profile';
import type { XY } from './deck';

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

/** How far the retaining walls of a cutting reach out of the portal at most (m) */
export const WALL_LEN_M = 36;
/** the wall stands this far (m) outside the road's edge, is this thick, and stands this much higher than the terrain behind it (the lip) */
export const WALL_OFFSET_M = 0.7;
export const WALL_THICK_M = 0.5;
export const WALL_LIP_M = 0.35;
/** a wall is at most this high (m); where the terrain stands over the road by less than WALL_MIN_M there is none */
export const WALL_MAX_M = 6;
export const WALL_MIN_M = 0.6;

/** One stretch of a retaining wall: its two ends (local metres), the height of the road at them and of the wall's top over the road. */
export interface WallRun { a: XY; b: XY; za: number; zb: number; ha: number; hb: number }

/**
 * The retaining walls of a cutting, one side (`side` +1 left of the way out of the portal, -1 right): the cutting's road (`line` from the portal outward at the levels
 * `z`) with the terrain beside it (`ground` at a place). Where the terrain stands over the road by more than WALL_MIN_M the wall holds it back, as high as it
 * stands over the road (at most WALL_MAX_M) and a lip more; it ends where the terrain has come down to the road's level.
 */
export function cuttingWalls(line: readonly XY[], z: readonly number[], half: number, side: 1 | -1, ground: (x: number, y: number) => number): WallRun[] {
  const out: WallRun[] = [];
  const at = (k: number): { p: XY; h: number } => {
    const p = line[Math.max(0, k - 1)]!, q = line[Math.min(line.length - 1, k + 1)]!;
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const u: XY = [(q[0] - p[0]) / d, (q[1] - p[1]) / d];
    const o = half + WALL_OFFSET_M;
    const p0 = line[k]!;
    const edge: XY = [p0[0] - u[1] * side * o, p0[1] + u[0] * side * o];
    // the terrain a little behind the wall, not at it (the shaped terrain slopes up from the road's edge)
    const behind: XY = [p0[0] - u[1] * side * (o + 1.5), p0[1] + u[0] * side * (o + 1.5)];
    return { p: edge, h: Math.min(WALL_MAX_M, ground(behind[0], behind[1]) - z[k]!) };
  };
  let prev = at(0);
  for (let k = 1; k < line.length; k++) {
    const cur = at(k);
    if (prev.h < WALL_MIN_M && cur.h < WALL_MIN_M) break;
    out.push({ a: prev.p, b: cur.p, za: z[k - 1]!, zb: z[k]!, ha: Math.max(0, prev.h) + WALL_LIP_M, hb: Math.max(0, cur.h) + WALL_LIP_M });
    prev = cur;
  }
  return out;
}
