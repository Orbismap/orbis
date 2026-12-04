// Puts an indoor plan on the map: three GeoJSON sources, its layers, the basemap's buildings cut out under it.
import { effect } from '@preact/signals';
import type { FeatureCollection, MultiLineString } from 'geojson';
import type { GeoJSONSource } from 'maplibre-gl';
import { EMPTY_MASK, setBuildingCut } from '../../data/landmarks';
import { watchLandmarkBuildings } from '../../map/landmark-buildings';
import type { MapEngine } from '../../map/types';
import { mapDark } from '../../state/view';
import type { InspectCard } from '../../layers/types';
import { ensurePoiIcons } from '../../render/poi-icons';
import { selectCard } from '../../state/selection';
import { sceneAt, type IndoorModel, type LabelProps } from './build';
import { levelGround } from './ground';
import { FIXTURE_ICONS } from './labels';
import { levelTitle } from './levels';
import { dimColours, indoorLayers, LAYERS, PICKABLE, railColour, SOURCES, SYMBOL_LAYERS, textColours, tintColour, UNDERGROUND } from './style';

const ATTRIBUTION = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a> (ODbL)';
const EMPTY = { type: 'FeatureCollection' as const, features: [] };

/** what a click on a badge shows */
export function cardOf(p: LabelProps, location: [number, number]): InspectCard {
  return {
    title: p.title ?? p.text, subtitle: p.type ?? '', color: p.color ?? '#969696', asPlace: true, location,
    facts: [{ label: 'Art', value: p.type ?? '', emphasis: true }, ...(p.level === undefined ? [] : [{ label: 'Etage', value: levelTitle(p.level) }])],
    links: p.osm ? [{ label: 'OpenStreetMap', url: `https://www.openstreetmap.org/${p.osm}` }] : [],
  };
}

/** the outlines of everything cut out of the basemap, as lines */
export function cutOutlines(model: IndoorModel): FeatureCollection<MultiLineString> {
  return {
    type: 'FeatureCollection',
    features: model.cut.footprints.map((f) => ({ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: f.geometry.flat() } })),
  };
}

/** Needs a ready map. */
export function mountIndoor(engine: MapEngine, model: IndoorModel): { show(level: number): void; destroy(): void } {
  const ml = engine.ml;
  // no simplification and a fine grid: the treads and wall quads are a few decimetres wide
  for (const id of Object.values(SOURCES)) engine.addSource(id, { type: 'geojson', data: EMPTY, tolerance: 0, maxzoom: 21, attribution: ATTRIBUTION });
  (ml.getSource(SOURCES.cut) as GeoJSONSource | undefined)?.setData(cutOutlines(model));
  // above the basemap's own buildings and labels: the plan covers what lies under it, and below ground the dimming reaches them too
  for (const layer of indoorLayers(mapDark.peek())) engine.addLayer(layer, layer.type === 'symbol' ? 'labels' : 'points');

  // the badges of the places are registered by the map itself
  ensurePoiIcons(ml, FIXTURE_ICONS);
  const stopPick = engine.onPick([...PICKABLE], {
    click(f) {
      if (f.geometry.type !== 'Point') return;
      selectCard('indoor', cardOf(f.properties as LabelProps, f.geometry.coordinates as [number, number]));
    },
  });

  const stopTheme = effect(() => {
    const dark = mapDark.value;
    for (const id of [LAYERS.ground, LAYERS.walls, LAYERS.steps, LAYERS.nosing, LAYERS.railBlocks]) ml.setPaintProperty(id, 'fill-extrusion-color', tintColour(dark));
    for (const id of SYMBOL_LAYERS) {
      ml.setPaintProperty(id, 'text-color', textColours(dark).text);
      ml.setPaintProperty(id, 'text-halo-color', textColours(dark).halo);
    }
    ml.setPaintProperty(LAYERS.rails, 'line-color', railColour(dark));
    ml.setPaintProperty(LAYERS.dim, 'background-color', dimColours(dark).dim);
    ml.setPaintProperty(LAYERS.footprints, 'line-color', dimColours(dark).line);
  });
  // without terrain the map draws a profiled line flat on the ground, over everything: blocks stand in for the handrails then
  const handrails = () => {
    if (!ml.getLayer(LAYERS.rails)) return;
    const terrain = !!ml.getTerrain();
    ml.setLayoutProperty(LAYERS.rails, 'visibility', terrain ? 'visible' : 'none');
    ml.setLayoutProperty(LAYERS.railBlocks, 'visibility', terrain ? 'none' : 'visible');
  };
  handrails();
  ml.on('terrain', handrails);

  const stopGround = levelGround(ml, model);
  const stopCut = watchLandmarkBuildings(ml);
  setBuildingCut('indoor', model.cut);

  return {
    show(level) {
      for (const id of UNDERGROUND) ml.setLayoutProperty(id, 'visibility', level < 0 ? 'visible' : 'none');
      const scene = sceneAt(model, level);
      for (const key of ['solid', 'stairs', 'rails', 'labels'] as const) (ml.getSource(SOURCES[key]) as GeoJSONSource | undefined)?.setData(scene[key]);
    },
    destroy() {
      stopTheme();
      stopGround();
      stopPick();
      ml.off('terrain', handrails);
      setBuildingCut('indoor', EMPTY_MASK);
      stopCut();
      engine.remove({ layers: Object.values(LAYERS), sources: Object.values(SOURCES) });
    },
  };
}
