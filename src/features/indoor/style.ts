// The map layers of the indoor plan and their colours, light and dark. Pure: specs only.
import type { ExpressionSpecification, LayerSpecification } from 'maplibre-gl';
import { FONT_BOLD, FONT_REGULAR } from '../../map/basemaps/vector';
import type { Tint } from './build';
import { FLOOR_M, WALL_GROW_ZOOM } from './measures';

export const SOURCES = { solid: 'indoor-solid', stairs: 'indoor-stairs', rails: 'indoor-rails', labels: 'indoor-labels', cut: 'indoor-cut' } as const;
export const LAYERS = {
  dim: 'indoor-dim', footprints: 'indoor-footprints', ground: 'indoor-ground', walls: 'indoor-walls', steps: 'indoor-steps', nosing: 'indoor-nosing', railBlocks: 'indoor-rail-blocks', rails: 'indoor-handrails',
  rooms: 'indoor-room-names', hints: 'indoor-hints', places: 'indoor-places', fixtures: 'indoor-fixtures', platforms: 'indoor-track-numbers',
} as const;
/** shown only while a level below ground is: the basemap darkened, the buildings cut out of it as thin outlines */
export const UNDERGROUND = [LAYERS.dim, LAYERS.footprints] as const;
export const dimColours = (dark: boolean) => (dark ? { dim: '#05070b', line: '#7d8aa3' } : { dim: '#273043', line: '#e3e8f1' });
export const DIM_OPACITY = 0.55;
/** the symbol layers, the most important last (placed first) */
export const SYMBOL_LAYERS = [LAYERS.rooms, LAYERS.hints, LAYERS.places, LAYERS.fixtures, LAYERS.platforms] as const;
/** the layers a click opens a card from */
export const PICKABLE = [LAYERS.places, LAYERS.fixtures] as const;
/** details of a few centimetres appear only this close */
const DETAIL_ZOOM = 17;
const MIN_ZOOM = 15;

/** what stands upright: shaded towards its foot, and grown out of the floor as the map comes closer */
export const UPRIGHT: readonly Tint[] = ['wall', 'column', 'shaft', 'elevator'];

/** a calm plan: a warm light floor with white walls and soft tints by use; in the dark, blue greys */
export const COLOURS: Record<'dark' | 'light', Record<Tint, string>> = {
  dark: {
    floor: '#252c39', corridor: '#2e3645', room: '#394356', shop: '#324a6d', food: '#5b4739', health: '#5a3f4f', toilets: '#2d4d56', service: '#3b4b41',
    platform: '#454872', edge: '#b39c55', bed: '#1c212b', track: '#737d8f',
    wall: '#8b97ac', column: '#78849a', shaft: '#5d7396', elevator: '#4d8bd0',
    step: '#99a2b1', stringer: '#626c7f', nose: '#dfe4ec', escalator: '#4a77b6', comb: '#a9ccf5', balustrade: '#93a4c0', rail: '#12161e',
    well: '#10141b', parapet: '#7c879b', cap: '#12161e', chevron: '#e8eef8', flat: '#4b5466', down0: '#262d3a', down1: '#384152', down2: '#4c566a', down3: '#636e83',
  },
  light: {
    floor: '#eeeae2', corridor: '#f7f4ee', room: '#e5e2dc', shop: '#d2e1f5', food: '#f9dcbd', health: '#f6d3dd', toilets: '#cde8e8', service: '#dde7d3',
    platform: '#d5d6f0', edge: '#e9c862', bed: '#bcb4a8', track: '#6f6a63',
    wall: '#ffffff', column: '#f4f1ea', shaft: '#c9d9ee', elevator: '#5e97d6',
    step: '#d9d2c5', stringer: '#a99f8f', nose: '#7d7263', escalator: '#79a4dd', comb: '#f4f8ff', balustrade: '#dbe6f5', rail: '#2e3541',
    well: '#4d4a45', parapet: '#d5d0c6', cap: '#3a404b', chevron: '#ffffff', flat: '#c9c2b5', down0: '#6b665d', down1: '#8a8478', down2: '#a9a294', down3: '#c6bfb0',
  },
};

export function tintColour(dark: boolean): ExpressionSpecification {
  const c = COLOURS[dark ? 'dark' : 'light'];
  return ['match', ['get', 'tint'], ...Object.entries(c).filter(([t]) => t !== 'floor').flat(), c.floor] as unknown as ExpressionSpecification;
}
export const railColour = (dark: boolean) => COLOURS[dark ? 'dark' : 'light'].rail;
export const textColours = (dark: boolean) => (dark ? { text: '#eef2f8', halo: '#171c25' } : { text: '#2b3038', halo: '#ffffff' });

function blocks(id: string, source: string, dark: boolean, filter: ExpressionSpecification, upright: boolean): LayerSpecification {
  const [from, to] = WALL_GROW_ZOOM;
  const height: ExpressionSpecification = upright ? ['interpolate', ['linear'], ['zoom'], from, ['+', ['get', 'base'], FLOOR_M], to, ['get', 'height']] : ['get', 'height'];
  return {
    id, type: 'fill-extrusion', source, minzoom: MIN_ZOOM, filter,
    paint: { 'fill-extrusion-color': tintColour(dark), 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': height, 'fill-extrusion-vertical-gradient': upright },
  };
}

function symbols(dark: boolean): LayerSpecification[] {
  const { text, halo } = textColours(dark);
  const symbol = (id: string, kind: string, minzoom: number, layout: Record<string, unknown>): LayerSpecification => ({
    id, type: 'symbol', source: SOURCES.labels, minzoom, filter: ['==', ['get', 'kind'], kind], layout,
    paint: { 'text-color': text, 'text-halo-color': halo, 'text-halo-width': 1.4 },
  });
  const words = (font: readonly string[], size: number) => ({ 'text-field': ['get', 'text'], 'text-font': [...font], 'text-size': size, 'text-max-width': 8 });
  const badge = (small: number, large: number) => ({ 'icon-image': ['get', 'icon'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 17, small, 19.5, large], 'icon-padding': 1 });
  return [
    symbol(LAYERS.rooms, 'room', 17.5, words(FONT_REGULAR, 10.5)),
    symbol(LAYERS.hints, 'hint', 18, words(FONT_BOLD, 10.5)),
    symbol(LAYERS.places, 'place', 17, {
      ...badge(0.55, 0.78), ...words(FONT_BOLD, 11), 'text-anchor': 'top', 'text-offset': [0, 1], 'text-optional': true, 'symbol-sort-key': ['get', 'sort'],
    }),
    symbol(LAYERS.fixtures, 'fixture', 17, badge(0.48, 0.66)),
    symbol(LAYERS.platforms, 'platform', 16, words(FONT_BOLD, 12)),
  ];
}

export function indoorLayers(dark: boolean): LayerSpecification[] {
  const upright: ExpressionSpecification = ['in', ['get', 'tint'], ['literal', [...UPRIGHT]]];
  const { dim, line } = dimColours(dark);
  return [
    { id: LAYERS.dim, type: 'background', layout: { visibility: 'none' }, paint: { 'background-color': dim, 'background-opacity': DIM_OPACITY } },
    {
      id: LAYERS.footprints, type: 'line', source: SOURCES.cut, minzoom: MIN_ZOOM, layout: { visibility: 'none', 'line-join': 'round' },
      paint: { 'line-color': line, 'line-width': ['interpolate', ['linear'], ['zoom'], 16, 0.6, 19, 1.2], 'line-opacity': 0.75 },
    },
    blocks(LAYERS.ground, SOURCES.solid, dark, ['!', upright], false),
    blocks(LAYERS.walls, SOURCES.solid, dark, upright, true),
    blocks(LAYERS.steps, SOURCES.stairs, dark, ['!', ['in', ['get', 'tint'], ['literal', ['rail', 'nose', 'comb']]]], true),
    { ...blocks(LAYERS.nosing, SOURCES.stairs, dark, ['in', ['get', 'tint'], ['literal', ['nose', 'comb']]], false), minzoom: DETAIL_ZOOM },
    blocks(LAYERS.railBlocks, SOURCES.stairs, dark, ['==', ['get', 'tint'], 'rail'], false),
    {
      id: LAYERS.rails, type: 'line', source: SOURCES.rails, minzoom: MIN_ZOOM,
      // the fork's property: the line stands at the heights of its profile, but only while the map has terrain
      layout: { 'line-cap': 'butt', 'line-join': 'round', 'line-elevation-profile': ['get', 'elevation'] } as Record<string, unknown>,
      paint: { 'line-color': railColour(dark), 'line-width': ['interpolate', ['linear'], ['zoom'], 16, 0.8, 19, 3] },
    } as LayerSpecification,
    ...symbols(dark),
  ];
}
