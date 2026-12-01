// The roads of the basemap draw a bridge flat on the ground, in the same layers as the road it carries. While Orbis Pro stands 3D decks on the
// bridges (`bridgesChannel.presented`) the flat copies step aside: over water or a valley they would float far below the deck.
// The filters of the layers are wrapped, and given back when the decks go (or when a style swap brought layers with their own filters).
import type { Map as MlMap } from 'maplibre-gl';

const NOT_BRIDGE = ['!=', ['get', 'brunnel'], 'bridge'];
/** layer id -> the filter it had and the one it has with the bridges left out */
const applied = new Map<string, { original: unknown; wrapped: string }>();

export function setFlatBridgesHidden(ml: MlMap, hidden: boolean): void {
  const layers = ml.getStyle()?.layers ?? [];
  for (const l of layers) {
    if (l.type !== 'line' && l.type !== 'fill') continue;
    const spec = l as { id: string; source?: string; 'source-layer'?: string; filter?: unknown };
    if (spec.source !== 'ofm' || spec['source-layer'] !== 'transportation') continue;
    const now = JSON.stringify(spec.filter ?? null);
    const mine = applied.get(spec.id);
    if (hidden) {
      if (mine?.wrapped === now) continue;
      const wrapped = spec.filter ? ['all', spec.filter, NOT_BRIDGE] : NOT_BRIDGE;
      applied.set(spec.id, { original: spec.filter ?? null, wrapped: JSON.stringify(wrapped) });
      ml.setFilter(spec.id, wrapped as never);
    } else if (mine) {
      applied.delete(spec.id);
      if (mine.wrapped === now) ml.setFilter(spec.id, mine.original as never);
    }
  }
}
