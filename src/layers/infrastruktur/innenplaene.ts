// "Innenpläne": the inside of stations, shopping centres and terminals in 3D (docs/INNENPLAN-PLAN.md), from indoor.pmtiles. The code that
// builds and draws the plans is loaded when the layer is switched on (features/indoor/).
import { osmPmtilesUrl } from '../../data/osmfiles';
import { COLOURS } from '../../features/indoor/style';
import { MIN_SHOW_ZOOM } from '../../features/indoor/measures';
import { defineLayer } from '../define';

/** a local file for testing, dev server only (`VITE_INDOOR_URL=/devdata/indoor.pmtiles pnpm dev`) */
const archive = async () => {
  const local = import.meta.env.DEV ? (import.meta.env.VITE_INDOOR_URL as string | undefined) : undefined;
  return local ? new URL(local, location.href).href : osmPmtilesUrl('indoor');
};

const swatch = (tint: keyof typeof COLOURS.light, label: string) => ({ color: COLOURS.light[tint], label, shape: 'square' as const });

export default defineLayer({
  id: 'innenplaene',
  category: 'infrastruktur',
  title: 'Innenpläne',
  summary: 'Das Innere von Bahnhöfen, Einkaufszentren und Terminals in 3D, Etage für Etage, aus OpenStreetMap',
  icon: 'building',
  color: '#5E97D6',
  form: 'areas',
  cadence: 'static',
  minZoom: MIN_SHOW_ZOOM,
  coverage: 'Europa',
  sources: [{ name: 'OpenStreetMap-Mitwirkende (Monatsauszug)', url: 'https://www.openstreetmap.org/copyright', license: 'ODbL 1.0' }],
  legend: { type: 'classes', items: [
    swatch('shop', 'Laden'), swatch('food', 'Essen und Trinken'), swatch('health', 'Gesundheit'), swatch('toilets', 'Toiletten'),
    swatch('platform', 'Bahnsteig'), swatch('elevator', 'Aufzug'), swatch('room', 'Raum'),
  ] },
  keywords: ['innenplan', 'indoor', 'bahnhof', 'etage', 'stockwerk', 'geschoss', 'einkaufszentrum', 'terminal', 'grundriss', 'rolltreppe', 'aufzug', 'toilette'],

  async mount(ctx) {
    const [{ startIndoor }, url] = await Promise.all([import('../../features/indoor/controller'), archive()]);
    // switched off while it was loading: add nothing
    if (ctx.signal.aborted) return { destroy() {} };
    return startIndoor(ctx, url);
  },
});
