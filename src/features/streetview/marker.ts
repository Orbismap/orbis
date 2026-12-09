// Where the open photo was taken and which way it looks, on the map.
import type { GeoJSONSource, LayerSpecification } from 'maplibre-gl';
import type { Feature } from 'geojson';
import type { MapEngine } from '../../map/types';
import { ensureIcons } from '../../render/icons';

const SRC = 'ui-streetview-src';
const LAYERS = ['ui-streetview-fov', 'ui-streetview-dot'];

export function photoMarker(engine: MapEngine) {
  let at: [number, number] | undefined;
  let dir = 0;
  let frame = 0;
  const data = (): Feature => ({ type: 'Feature', properties: { dir }, geometry: { type: 'Point', coordinates: at! } });
  const draw = () => {
    frame = 0;
    if (!at) return;
    const src = engine.ml.getSource(SRC) as GeoJSONSource | undefined;
    if (src) return void src.setData(data());
    ensureIcons(engine.ml, ['fov']);
    engine.addSource(SRC, { type: 'geojson', data: data() });
    engine.addLayer({
      id: LAYERS[0]!, type: 'symbol', source: SRC,
      layout: { 'icon-image': 'fov', 'icon-size': 2.4, 'icon-rotate': ['get', 'dir'], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map' },
      paint: { 'icon-color': '#ffffff', 'icon-opacity': 0.75 },
    } as LayerSpecification, 'top');
    engine.addLayer({ id: LAYERS[1]!, type: 'circle', source: SRC, paint: { 'circle-radius': 7, 'circle-color': '#05C46B', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5 } }, 'top');
  };
  const later = () => void (frame ||= requestAnimationFrame(draw));

  return {
    move(to: [number, number]) {
      at = to;
      later();
      if (!engine.ml.getBounds().contains(to)) engine.flyTo({ center: to, duration: 600 });
    },
    turn(bearing: number) {
      dir = bearing;
      later();
    },
    remove() {
      cancelAnimationFrame(frame);
      engine.remove({ layers: LAYERS, sources: [SRC] });
    },
  };
}
