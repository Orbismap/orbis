// Street photos of Mapillary: the coverage as lines (from zoom 16.5 also each photo as a dot), a click opens the viewer
// (features/streetview). 360° coverage is the main thing, 2D lies thin underneath as the replacement.
// Hidden during navigation: Mapillary's terms rule out use for route guidance that follows the device.
import { computed, effect, untracked } from '@preact/signals';
import type { FilterSpecification } from 'maplibre-gl';
import { BUILTIN_TOKEN, COVERAGE_TILES, findPhoto, searchRadius, type PhotoMode } from '../../data/mapillary';
import type { Expr } from '../../render/common';
import { vectorTileLayer, type VtPart } from '../../render/vectortiles';
import { naviActive } from '../../state/navigation';
import { closeStreetView, openStreetView } from '../../state/streetview';
import { toast } from '../../ui/toast';
import { defineLayer } from '../define';
import type { LayerHandle } from '../types';

const PANO = '#05C46B';
const FLAT = '#7C8CA0';
const MIN_ZOOM = 11;
const DOT_ZOOM = 16.5;
const IS_PANO: Expr = ['to-boolean', ['get', 'is_pano']];

export default defineLayer({
  id: 'strassenbilder',
  category: 'medien',
  title: 'Straßenbilder',
  summary: 'Fotos auf Straßenhöhe, rundum (360°) wo vorhanden, Klick auf eine Linie öffnet die Ansicht',
  icon: 'camera',
  color: PANO,
  form: 'lines',
  cadence: 'daily',
  minZoom: MIN_ZOOM,
  sources: [{ name: 'Mapillary und seine Mitwirkenden', url: 'https://www.mapillary.com/', license: 'CC BY-SA 4.0' }],
  keys: [{ id: 'mapillary', required: !BUILTIN_TOKEN }],
  options: [{ id: 'bilder', label: 'Bilder', type: 'select', default: 'bevorzugt', choices: [{ value: 'bevorzugt', label: '360°, sonst 2D' }, { value: 'nur360', label: 'Nur 360°' }] }],
  legend: (o) => ({
    type: 'classes',
    items: [{ color: PANO, label: '360°-Bilder', shape: 'line' }, ...(o.bilder === 'nur360' ? [] : [{ color: FLAT, label: '2D-Bilder (Ersatz)', shape: 'line' as const }])],
  }),
  keywords: ['street view', 'streetview', 'mapillary', '360', 'panorama', 'foto', 'straßenansicht'],

  mount(ctx) {
    const mode = computed(() => ctx.options.value.bilder as PhotoMode);
    const token = computed(() => ctx.key('mapillary').value?.trim() || BUILTIN_TOKEN);
    const flatFilter = (extra?: Expr) => computed<FilterSpecification>(() => (mode.value === 'nur360' ? ['boolean', false] : extra ?? ['!', IS_PANO]) as FilterSpecification);
    const parts: VtPart[] = [
      { id: 'flat', sourceLayer: 'sequence', kind: 'line', color: FLAT, size: ['interpolate', ['linear'], ['zoom'], 11, 0.8, 17, 2.5], opacity: 0.65, filter: flatFilter() },
      { id: 'pano', sourceLayer: 'sequence', kind: 'line', color: PANO, size: ['interpolate', ['linear'], ['zoom'], 11, 1.4, 17, 4.5], filter: IS_PANO as FilterSpecification },
      { id: 'flat-dot', sourceLayer: 'image', kind: 'circle', color: FLAT, size: 2.5, opacity: 0.8, minZoom: DOT_ZOOM, filter: flatFilter() },
      { id: 'pano-dot', sourceLayer: 'image', kind: 'circle', color: PANO, size: 4.5, minZoom: DOT_ZOOM, filter: IS_PANO as FilterSpecification },
    ];

    let search: AbortController | undefined;
    let kit: LayerHandle | undefined;
    // a new key means new tile addresses: the layer is built again
    const stop = effect(() => {
      const t = token.value;
      untracked(() => {
        kit?.destroy();
        kit = undefined;
        if (!t) return;
        kit = vectorTileLayer(ctx, {
          tiles: COVERAGE_TILES + encodeURIComponent(t),
          minzoom: MIN_ZOOM,
          maxzoom: 14,
          idKey: 'id',
          attribution: '<a href="https://www.mapillary.com/" target="_blank" rel="noopener">© Mapillary</a>',
          errorNote: 'Kacheln von Mapillary nicht ladbar (Schlüssel falsch oder Tageslimit erreicht)',
          parts: parts.map((p) => ({ ...p, minZoom: p.minZoom ?? MIN_ZOOM })),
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
      });
    });

    return {
      destroy() {
        search?.abort();
        stop();
        kit?.destroy();
        closeStreetView();
      },
    };
  },
});
