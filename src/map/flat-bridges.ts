// The roads of the basemap draw a bridge flat on the ground, in the same layers as the road it carries. Where Orbis Pro stands a 3D deck on a bridge
// (`bridgeFootprints`: the corridors of the published bridges) the flat copy steps aside: over water or a valley it would float far below the deck.
// A bridge without a deck (its tiles still loading, too big, failed) keeps its line: it is left out by place (`within`), not all bridges at once.
// The filters of the layers are wrapped, and given back when the decks go (or when a style swap brought layers with their own filters).
import type { Map as MlMap } from 'maplibre-gl';

/** the polygons of a `MultiPolygon` (GeoJSON coordinates) */
export type Footprint = number[][][][];

/** The filter part that is true outside the decks: not a bridge (the feature property `isBridge` tests) that lies within the corridors of the footprint. */
export function outsideDecks(isBridge: unknown[], footprint: Footprint): unknown[] {
  return ['!', ['all', isBridge, ['within', { type: 'MultiPolygon', coordinates: footprint }]]];
}

const IS_BRIDGE = ['==', ['get', 'brunnel'], 'bridge'];
/** layer id -> the filter it had and the one it has with the bridges left out */
const applied = new Map<string, { original: unknown; wrapped: string }>();

/** Leaves the bridges inside `footprint` out of the road layers; with null gives the filters back. */
export function setFlatBridgesHidden(ml: MlMap, footprint: Footprint | null): void {
  const layers = ml.getStyle()?.layers ?? [];
  // the wrapped part is made once for all layers
  const outside = footprint ? outsideDecks(IS_BRIDGE, footprint) : null;
  for (const l of layers) {
    if (l.type !== 'line' && l.type !== 'fill') continue;
    const spec = l as { id: string; source?: string; 'source-layer'?: string; filter?: unknown };
    if (spec.source !== 'ofm' || spec['source-layer'] !== 'transportation') continue;
    const now = JSON.stringify(spec.filter ?? null);
    const mine = applied.get(spec.id);
    // the filter the layer has of its own: the one we replaced, unless a style swap put another there
    const original = mine && mine.wrapped === now ? mine.original : spec.filter ?? null;
    if (outside) {
      const wrapped = original ? ['all', original, outside] : outside;
      const text = JSON.stringify(wrapped);
      if (text === now) { applied.set(spec.id, { original, wrapped: text }); continue; }
      applied.set(spec.id, { original, wrapped: text });
      ml.setFilter(spec.id, wrapped as never);
    } else if (mine) {
      applied.delete(spec.id);
      if (mine.wrapped === now) ml.setFilter(spec.id, mine.original as never);
    }
  }
}
