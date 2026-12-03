// Puts the hints on the bridge pieces (`hint-match.ts` finds which belong to which). Done where the pieces are made (`source.ts`), after they are
// joined and before they are grouped: a piece that lies in an outline puts its neighbours under the same outline in its group.
import type { BridgeHints, BridgeSample, StepHints } from '../../ext/types';
import type { LngLat } from './chains';
import { inclineFor, matchLines, matchOutline, matchSteps, outlineReach, ringsNear } from './hint-match';
import type { HintArea, HintTile } from './hints';

/**
 * Sets `hints` on the bridges (not the tunnels) that the hint tiles know something of: the outline they lie in (with the tiles it stands on:
 * `tilesOfGroup` asks for them), its height, structure and support, and the headroom of the way they run along. What a piece gets depends only on the
 * hints near it and on the tiles its outline reaches: a group built from all of them is the same whatever else is loaded.
 */
export function attachHints(pieces: readonly BridgeSample[], tiles: readonly HintTile[]): void {
  const areas = tiles.flatMap((t) => t.areas), lines = tiles.flatMap((t) => t.lines);
  if (!areas.length && !lines.length) return;
  const byKey = new Map<string, HintArea[]>();
  for (const a of areas) (byKey.get(a.key) ?? byKey.set(a.key, []).get(a.key)!).push(a);
  for (const b of pieces) {
    if (b.tunnel) continue;
    const hints: BridgeHints = {};
    let structure: string | undefined;
    const outline = matchOutline(b.line, b.layer, areas);
    if (outline) {
      const reach = outlineReach(outline.seed, byKey.get(outline.key)!);
      const first = <T>(pick: (a: HintArea) => T | undefined) => reach.rings.map(pick).find((v) => v !== undefined);
      hints.outline = { id: outline.key, rings: ringsNear(reach.rings, b.line).map((r) => r.ring), tiles: reach.tiles };
      const height = first((a) => a.height);
      if (height !== undefined) hints.height = height;
      structure = first((a) => a.structure);
      const support = first((a) => a.support);
      if (support !== undefined) hints.support = support;
    }
    const along = matchLines(b.line, b.layer, lines);
    const clearances = along.map((l) => l.clearance).filter((v): v is number => v !== undefined);
    if (clearances.length) hints.clearance = Math.max(...clearances);
    // the way's own structure first (the smallest of them when the pieces of one way differ), else the outline's
    structure = along.map((l) => l.structure).filter((v): v is string => v !== undefined).sort()[0] ?? structure;
    if (structure !== undefined) hints.structure = structure;
    if (Object.keys(hints).length) b.hints = hints;
  }
}

/**
 * What the hint tiles say of a flight of steps (a line of the road network, `level` its OSM layer): the hint flight it overlaps (see `matchSteps`),
 * with the incline as seen along this line. Undefined where none matches or the hint holds nothing of use. Only steps the hint tiles list have
 * one: the base map has all steps, the hint tiles only those with tags (`step_count`, `incline`, `handrail`, `ramp`).
 */
export function stepHintsOf(line: readonly LngLat[], level: number, tiles: readonly HintTile[]): StepHints | undefined {
  const m = matchSteps(line, level, tiles.flatMap((t) => t.steps));
  if (!m) return undefined;
  const out: StepHints = {};
  const incline = inclineFor(m.hint.incline, m.reversed);
  if (incline) out.incline = incline;
  if (m.hint.stepCount !== undefined) out.stepCount = m.hint.stepCount;
  if (m.hint.handrail) out.handrail = m.hint.handrail;
  if (m.hint.ramp) out.ramp = true;
  return Object.keys(out).length ? out : undefined;
}
