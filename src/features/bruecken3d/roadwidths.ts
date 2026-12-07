// The width of a road deck by what OpenStreetMap says of the street on it (the `roads` tiles, `features/strassen/roadhints.ts`): the street network
// (`render/roadnet.ts`) gives its bridge lines the same width, so the deck and the road on it meet the street before and after it.
import type { BridgeSample } from '../../ext/types';
import { localFrame } from '../../render/roadgeom';
import { hintMatcher, type RoadHint } from '../../render/roadwidth';

/** a road deck is this much wider than its carriageway (m, both kerbs together) */
export const DECK_KERBS_M = 1.4;

/**
 * Sets `widthM` of the road decks (not the tunnels) whose street the hints say the width of: the carriageway's as the street network has it,
 * with the kerbs. `classes`: the drawing class of each piece; a piece without one keeps its width.
 */
export function roadWidths(pieces: readonly BridgeSample[], hints: readonly RoadHint[], classes: ReadonlyMap<BridgeSample, string>): void {
  const first = pieces.find((b) => b.kind === 'road' && !b.tunnel);
  if (!hints.length || !first) return;
  const fr = localFrame(first.line[0]![0], first.line[0]![1]);
  const measured = hintMatcher(hints, fr.to, true);
  for (const b of pieces) {
    const cls = classes.get(b);
    if (b.tunnel || b.kind !== 'road' || !cls) continue;
    const w = measured(b.line.map(fr.to), cls, b.widthM - DECK_KERBS_M).w;
    if (w !== undefined) b.widthM = Math.round((w + DECK_KERBS_M) * 10) / 10;
  }
}
