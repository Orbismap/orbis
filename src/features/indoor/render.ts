// Puts indoor plans on the map: three GeoJSON sources and their layers; under the plan shown the basemap's buildings are cut out and the
// ground is levelled. One mount serves one plan after the other.
import { effect, type ReadonlySignal } from '@preact/signals';
import type { FeatureCollection, MultiLineString } from 'geojson';
import type { GeoJSONSource } from 'maplibre-gl';
import { EMPTY_MASK, setBuildingCut, type LandmarkMask } from '../../data/landmarks';
import type { InspectCard } from '../../layers/types';
import { watchLandmarkBuildings } from '../../map/landmark-buildings';
import type { MapEngine } from '../../map/types';
import { ensurePoiIcons } from '../../render/poi-icons';
import { mapDark } from '../../state/view';
import type { IndoorScene, LabelProps } from './build';
import { levelGround } from './ground';
import { FIXTURE_ICONS } from './labels';
import { levelTitle } from './levels';
import type { PlanInfo } from './source';
import { DIM_OPACITY, dimColours, indoorLayers, LAYERS, PICKABLE, railColour, SOURCES, SYMBOL_LAYERS, textColours, tintColour, UNDERGROUND } from './style';

const ATTRIBUTION = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a> (ODbL)';
const EMPTY = { type: 'FeatureCollection' as const, features: [] };
const BLOCKS = [LAYERS.ground, LAYERS.walls, LAYERS.steps, LAYERS.nosing, LAYERS.railBlocks] as const;
const DRAWN = ['solid', 'stairs', 'rails', 'labels'] as const;

/** what a click on a badge shows */
export function cardOf(p: LabelProps, location: [number, number]): InspectCard {
  return {
    title: p.title ?? p.text, subtitle: p.type ?? '', color: p.color ?? '#969696', asPlace: true, location,
    facts: [{ label: 'Art', value: p.type ?? '', emphasis: true }, ...(p.level === undefined ? [] : [{ label: 'Etage', value: levelTitle(p.level) }])],
    links: p.osm ? [{ label: 'OpenStreetMap', url: `https://www.openstreetmap.org/${p.osm}` }] : [],
  };
}

/** the outlines of everything cut out of the basemap, as lines */
export function cutOutlines(cut: LandmarkMask): FeatureCollection<MultiLineString> {
  return {
    type: 'FeatureCollection',
    features: cut.footprints.map((f) => ({ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: f.geometry.flat() } })),
  };
}

export interface IndoorRender {
  /** the plan whose scenes follow; null takes the plan off the map */
  plan(info: PlanInfo | null): void;
  draw(scene: IndoorScene, level: number): void;
  destroy(): void;
}

/** Needs a ready map. */
export function mountIndoor(engine: MapEngine, opacity: ReadonlySignal<number>, select: (card: InspectCard) => void): IndoorRender {
  const ml = engine.ml;
  // no simplification and a fine grid: the treads and wall quads are a few decimetres wide
  for (const id of Object.values(SOURCES)) engine.addSource(id, { type: 'geojson', data: EMPTY, tolerance: 0, maxzoom: 21, attribution: ATTRIBUTION });
  const set = (id: string, data: FeatureCollection) => (ml.getSource(id) as GeoJSONSource | undefined)?.setData(data);
  // above the basemap's own buildings and labels: the plan covers what lies under it, and below ground the dimming reaches them too
  for (const layer of indoorLayers(mapDark.peek())) engine.addLayer(layer, layer.type === 'symbol' ? 'labels' : 'points');
  const below = (on: boolean) => { for (const id of UNDERGROUND) ml.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); };

  // the badges of the places are registered by the map itself
  ensurePoiIcons(ml, FIXTURE_ICONS);
  const stopPick = engine.onPick([...PICKABLE], {
    click(f) {
      if (f.geometry.type !== 'Point') return;
      select(cardOf(f.properties as LabelProps, f.geometry.coordinates as [number, number]));
    },
  });

  const stopTheme = effect(() => {
    const dark = mapDark.value;
    for (const id of BLOCKS) ml.setPaintProperty(id, 'fill-extrusion-color', tintColour(dark));
    for (const id of SYMBOL_LAYERS) {
      ml.setPaintProperty(id, 'text-color', textColours(dark).text);
      ml.setPaintProperty(id, 'text-halo-color', textColours(dark).halo);
    }
    ml.setPaintProperty(LAYERS.rails, 'line-color', railColour(dark));
    ml.setPaintProperty(LAYERS.dim, 'background-color', dimColours(dark).dim);
    ml.setPaintProperty(LAYERS.footprints, 'line-color', dimColours(dark).line);
  });
  const stopOpacity = effect(() => {
    const o = opacity.value;
    for (const id of BLOCKS) ml.setPaintProperty(id, 'fill-extrusion-opacity', o);
    ml.setPaintProperty(LAYERS.rails, 'line-opacity', o);
    ml.setPaintProperty(LAYERS.dim, 'background-opacity', DIM_OPACITY * o);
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

  const stopCut = watchLandmarkBuildings(ml);
  let stopGround = () => {};
  const clear = () => {
    for (const key of DRAWN) set(SOURCES[key], EMPTY);
    below(false);
  };

  return {
    plan(info) {
      stopGround();
      stopGround = info ? levelGround(ml, `v:${info.venue}`, info.ground) : () => {};
      setBuildingCut('indoor', info?.cut ?? EMPTY_MASK);
      set(SOURCES.cut, info ? cutOutlines(info.cut) : EMPTY);
      if (!info) clear();
    },
    draw(scene, level) {
      below(level < 0);
      for (const key of DRAWN) set(SOURCES[key], scene[key]);
    },
    destroy() {
      stopTheme();
      stopOpacity();
      stopGround();
      stopPick();
      ml.off('terrain', handrails);
      setBuildingCut('indoor', EMPTY_MASK);
      stopCut();
      engine.remove({ layers: Object.values(LAYERS), sources: Object.values(SOURCES) });
    },
  };
}
