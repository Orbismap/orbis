// The roads of the basemap draw a bridge flat on the ground, in the same layers as the road it carries. Where Orbis Pro has the lines of a deck on the map (the
// layer `strassenmarkierungen` draws them with a height profile, `bridgesCovered`) the flat copy steps aside: over water or a valley it would float far below
// the deck. A bridge without a deck (its tiles still loading, too big, failed) keeps its line.
//
// Two ways to leave a bridge out, by what the layer draws:
//  - a layer that draws ONLY bridges (its filter asks for `brunnel=bridge`) is MUTED (`setLayerMuted`: no new tiles, nothing reparsed, the source keeps loading)
//    once every bridge of the view is covered (`complete`). While some bridge is not covered the layer is drawn, with the filter below.
//  - a layer that draws bridges along with the roads (MapLibre can mute a whole layer only) keeps the filter that leaves out the bridges within the corridors of
//    the covered decks (`within`), as before; the same for a bridge-only layer while the cover is partial.
// The filters are wrapped, and given back when the decks go (or when a style swap brought layers with their own filters). Nothing here runs unless there is a
// cover: with Pro or the 3D option off, no layer is touched.
import type { Map as MlMap } from 'maplibre-gl';

/** the polygons of a `MultiPolygon` (GeoJSON coordinates) */
export type Footprint = number[][][][];

/** What is covered: the corridors of the covered decks, and whether all bridges of the view are. */
export interface FlatCover { footprint: Footprint; complete: boolean }

/** The filter part that is true outside the decks: not a bridge (the feature property `isBridge` tests) that lies within the corridors of the footprint. */
export function outsideDecks(isBridge: unknown[], footprint: Footprint): unknown[] {
  return ['!', ['all', isBridge, ['within', { type: 'MultiPolygon', coordinates: footprint }]]];
}

const IS_BRIDGE = ['==', ['get', 'brunnel'], 'bridge'];
const isBridgeTest = (f: unknown) => JSON.stringify(f) === JSON.stringify(IS_BRIDGE) || JSON.stringify(f) === JSON.stringify(['==', 'brunnel', 'bridge']);

/** Does a layer draw nothing but bridges: its filter is the bridge test, or an `all` that has it among its parts. */
export function drawsOnlyBridges(filter: unknown): boolean {
  if (!Array.isArray(filter)) return false;
  if (isBridgeTest(filter)) return true;
  return filter[0] === 'all' && filter.slice(1).some(isBridgeTest);
}

/** the road layers of the basemap: lines and fills of the transportation layer */
function roadLayers(ml: MlMap): { id: string; filter: unknown }[] {
  const out: { id: string; filter: unknown }[] = [];
  for (const l of ml.getStyle()?.layers ?? []) {
    if (l.type !== 'line' && l.type !== 'fill') continue;
    const spec = l as { id: string; source?: string; 'source-layer'?: string; filter?: unknown };
    if (spec.source !== 'ofm' || spec['source-layer'] !== 'transportation') continue;
    out.push({ id: spec.id, filter: spec.filter ?? null });
  }
  return out;
}

/** layer id -> the filter it had and the one it has with the bridges left out */
const applied = new Map<string, { original: unknown; wrapped: string }>();
/** the layers that are muted */
const muted = new Set<string>();

/** Leaves the covered bridges out of the road layers (muting what draws only bridges once the cover is complete); with null gives everything back. */
export function setFlatBridgesHidden(ml: MlMap, cover: FlatCover | null): void {
  // the wrapped part is made once for all layers
  const outside = cover ? outsideDecks(IS_BRIDGE, cover.footprint) : null;
  const seen = new Set<string>();
  for (const { id, filter } of roadLayers(ml)) {
    seen.add(id);
    const now = JSON.stringify(filter);
    const mine = applied.get(id);
    // the filter the layer has of its own: the one we replaced, unless a style swap put another there
    const original = mine && mine.wrapped === now ? mine.original : filter;
    const mute = !!cover && cover.complete && drawsOnlyBridges(original);
    // muting is asserted again on every call (a style swap may have brought the layer back unmuted), and taken back once
    if (mute || muted.has(id)) ml.setLayerMuted(id, mute);
    if (mute) muted.add(id); else muted.delete(id);
    if (outside && !mute) {
      const wrapped = original ? ['all', original, outside] : outside;
      const text = JSON.stringify(wrapped);
      applied.set(id, { original, wrapped: text });
      if (text !== now) ml.setFilter(id, wrapped as never);
    } else if (mine) {
      // muted, or nothing covered: the layer has its own filter again
      applied.delete(id);
      if (mine.wrapped === now) ml.setFilter(id, mine.original as never);
    }
  }
  // a layer that went (a style swap) is not muted any more: the new one with its id is drawn until it is muted afresh
  for (const id of [...muted]) if (!seen.has(id)) muted.delete(id);
}

let clipped = false;

/**
 * The road name labels of the basemap leave out what lies wholly within the covered corridors (`setSymbolClip`: nothing is reparsed), and the labels of the decks
 * are drawn by their own twin layers (`layers/verkehr/deck-twin.ts`) at the height of the deck. Null puts them back.
 */
export function setFlatLabelsClipped(ml: MlMap, cover: FlatCover | null): void {
  // nothing was clipped and nothing is: the map is not touched (Pro or the 3D option off)
  if (!cover && !clipped) return;
  clipped = !!cover;
  const ids = (ml.getStyle()?.layers ?? []).filter((l) => l.type === 'symbol' && (l as { source?: string }).source === 'ofm' && (l as { 'source-layer'?: string })['source-layer'] === 'transportation_name' && !l.id.endsWith('.deck')).map((l) => l.id);
  if (ids.length) ml.setSymbolClip(ids, cover ? { type: 'MultiPolygon', coordinates: cover.footprint } : null);
}
