// Street photos of Mapillary: far out a carpet of dots, from zoom 10 the coverage as lines (from zoom 16.5 also each
// photo as a dot), a click on those opens the viewer
// (features/streetview). 360° coverage is the main thing, 2D lies thin underneath as the replacement.
// Three views as on Mapillary (data/mapillary `Coverage`): best, all, and best with the missing streets in red.
// Hidden during navigation: Mapillary's terms rule out use for route guidance that follows the device.
import { computed, effect, untracked } from '@preact/signals';
import type { FilterSpecification } from 'maplibre-gl';
import { BUILTIN_TOKEN, COVERAGE_TILES, GOOD_QUALITY, MATCHED_TILES, findPhoto, searchRadius, type Coverage, type PhotoMode } from '../../data/mapillary';
import { GAP_COLOR, GAP_ZOOM, gapLines } from '../../render/coveragegaps';
import type { Expr } from '../../render/common';
import { vectorTileLayer, type VtPart } from '../../render/vectortiles';
import { naviActive } from '../../state/navigation';
import { closeStreetView, openStreetView } from '../../state/streetview';
import { toast } from '../../ui/toast';
import { defineLayer } from '../define';
import type { LayerHandle } from '../types';

const PANO = '#05C46B';
const FLAT = '#7C8CA0';
/**
 * Below: Mapillary's `overview` points; from here on its `sequence` lines. Its line tiles of the zooms below are huge
 * (measured at zoom 6: 12 MB and 15 to 19 s each, zoom 10: 0.7 MB), so they are never asked for.
 */
const LINE_ZOOM = 10;
/** The last tiles that hold the overview points; further in they are drawn larger. */
const OVERVIEW_TILES_TO = 5;
/** From here on the lines lie over everything, so the 3D streets do not hide them; below, the place names stay on top. */
const OVER_ZOOM = 14;
const DOT_ZOOM = 16.5;
const IS_PANO: Expr = ['to-boolean', ['get', 'is_pano']];

export default defineLayer({
  id: 'strassenbilder',
  category: 'medien',
  title: 'Straßenbilder',
  summary: 'Fotos auf Straßenhöhe, rundum (360°) wo vorhanden, hineinzoomen und eine Linie anklicken',
  icon: 'camera',
  color: PANO,
  form: 'lines',
  cadence: 'daily',
  sources: [{ name: 'Mapillary und seine Mitwirkenden', url: 'https://www.mapillary.com/', license: 'CC BY-SA 4.0' }],
  keys: [{ id: 'mapillary', required: !BUILTIN_TOKEN }],
  options: [
    { id: 'abdeckung', label: 'Abdeckung', type: 'select', default: 'beste', choices: [{ value: 'beste', label: 'Beste Abdeckung' }, { value: 'alle', label: 'Alle' }, { value: 'fehlend', label: 'Fehlende Abdeckung' }] },
    { id: 'nur360', label: 'Nur 360°', type: 'toggle', default: false },
  ],
  legend: (o) => ({
    type: 'classes',
    items: [
      { color: PANO, label: '360°-Bilder', shape: 'line' },
      ...(o.nur360 ? [] : [{ color: FLAT, label: '2D-Bilder (Ersatz)', shape: 'line' as const }]),
      ...(o.abdeckung === 'fehlend' ? [{ color: GAP_COLOR, label: `Straße ohne gute Aufnahme (ab Zoom ${GAP_ZOOM})`, shape: 'line' as const }] : []),
    ],
  }),
  keywords: ['street view', 'streetview', 'mapillary', '360', 'panorama', 'foto', 'straßenansicht'],

  mount(ctx) {
    const view = computed(() => ctx.options.value.abdeckung as Coverage);
    const mode = computed<PhotoMode>(() => (ctx.options.value.nur360 ? 'nur360' : 'bevorzugt'));
    const token = computed(() => ctx.key('mapillary').value?.trim() || BUILTIN_TOKEN);
    /** what counts in the chosen view: panoramas or 2D, and outside "Alle" only the good ones */
    const filterOf = (pano: boolean) =>
      computed(() => {
        if (!pano && mode.value === 'nur360') return ['boolean', false] as unknown as FilterSpecification;
        const kind: Expr = pano ? IS_PANO : ['!', IS_PANO];
        return (view.value === 'alle' ? kind : ['all', kind, ['>=', ['coalesce', ['get', 'quality_score'], 0], GOOD_QUALITY]]) as unknown as FilterSpecification;
      });
    const flat = filterOf(false);
    const pano = filterOf(true);
    // the overview points carry no quality score: far out they show all coverage, or all panoramas
    const everywhere = computed(() => (mode.value === 'nur360' ? IS_PANO : ['boolean', true]) as unknown as FilterSpecification);
    const lines = (id: string, color: string, filter: typeof flat, width: [far: number, near: number, close: number], opacity: number): VtPart[] => {
      const size: Expr = ['interpolate', ['linear'], ['zoom'], LINE_ZOOM, width[0], 11, width[1], 17, width[2]];
      const part = { sourceLayer: 'sequence', kind: 'line' as const, color, size, opacity, filter };
      return [
        { ...part, id: `${id}-far`, minZoom: LINE_ZOOM, maxZoom: OVER_ZOOM },
        // over the streets and bridges of `strassenmarkierungen`, which would hide the lines
        { ...part, id, minZoom: OVER_ZOOM, slot: 'top', unoccluded: true },
      ];
    };
    const parts: VtPart[] = [
      ...lines('flat', FLAT, flat, [0.5, 0.8, 2.5], 0.65),
      ...lines('pano', PANO, pano, [1, 1.4, 4.5], 1),
      { id: 'flat-dot', sourceLayer: 'image', kind: 'circle', color: FLAT, size: 2.5, opacity: 0.8, minZoom: DOT_ZOOM, slot: 'top', filter: flat },
      { id: 'pano-dot', sourceLayer: 'image', kind: 'circle', color: PANO, size: 4.5, minZoom: DOT_ZOOM, slot: 'top', filter: pano },
    ];

    const dots: VtPart[] = [{
      id: 'dots', sourceLayer: 'overview', kind: 'circle', color: PANO, size: ['interpolate', ['linear'], ['zoom'], 0, 1, OVERVIEW_TILES_TO, 2.2, 8, 6, LINE_ZOOM, 11],
      opacity: 0.85, casing: false, pick: false, maxZoom: LINE_ZOOM, slot: 'lines', filter: everywhere,
    }];

    let search: AbortController | undefined;
    let kit: LayerHandle | undefined;
    let far: LayerHandle | undefined;
    let stopGaps: (() => void) | undefined;
    const clear = () => {
      stopGaps?.();
      stopGaps = undefined;
      kit?.destroy();
      far?.destroy();
      kit = far = undefined;
    };
    // another key or another view means other tiles: the layer is built again
    const stop = effect(() => {
      const t = token.value;
      const v = view.value;
      if (v === 'fehlend') mode.value; // the red lines depend on it too
      untracked(() => {
        clear();
        if (!t) return;
        const source = {
          tiles: (v === 'alle' ? COVERAGE_TILES : MATCHED_TILES) + encodeURIComponent(t),
          idKey: 'id',
          attribution: '<a href="https://www.mapillary.com/" target="_blank" rel="noopener">© Mapillary</a>',
          errorNote: 'Kacheln von Mapillary nicht ladbar (Schlüssel falsch oder Tageslimit erreicht)',
        };
        kit = vectorTileLayer(ctx, {
          ...source,
          minzoom: LINE_ZOOM,
          maxzoom: 14,
          parts,
          hideWhenPresented: { when: naviActive, parts: parts.map((p) => p.id) },
          async activate(feature, part, at) {
            search?.abort();
            const ctl = (search = new AbortController());
            const wanted = mode.peek();
            const point = feature.geometry.type === 'Point' ? (feature.geometry.coordinates as [number, number]) : at;
            // what the tile itself names, should the search find nothing
            const named = part.kind === 'circle' ? feature.properties.id : feature.properties.image_id;
            const photo = await findPhoto(t, point, searchRadius(ctx.map.ml.getZoom(), point[1]), wanted, ctl.signal).catch(() => null);
            if (ctl.signal.aborted || ctx.signal.aborted) return;
            const imageId = photo?.id ?? (named ? String(named) : undefined);
            if (imageId) openStreetView({ imageId, token: t, mode: wanted });
            else toast('Hier gibt es kein Bild');
          },
        });
        // a source of its own: it stops at the last overview tiles, the lines start at LINE_ZOOM
        far = vectorTileLayer(ctx, { ...source, name: 'far', minzoom: 0, maxzoom: OVERVIEW_TILES_TO, parts: dots, hideWhenPresented: { when: naviActive, parts: ['dots'] } });
        if (v !== 'fehlend') return;
        stopGaps = gapLines(ctx, {
          source: `${ctx.id}-src`,
          filter: () => (mode.peek() === 'nur360' ? pano.peek() : (['any', pano.peek(), flat.peek()] as unknown as FilterSpecification)),
        });
      });
    });

    return {
      destroy() {
        search?.abort();
        stop();
        clear();
        closeStreetView();
      },
    };
  },
});
