// The terrain shaping of one map, for whoever shapes its ground (the 3D bridges of the extension through `ext/loader.ts`, the indoor plans):
// a claim switches this map's elevation sources to the shaped tiles.
import type { Map as MlMap } from 'maplibre-gl';
import type { TerrainShaping } from '../ext/types';
import { HILLSHADE_SOURCE, TERRAIN_SOURCE } from './basemaps';
import { demShaping } from './dem-shaping';

export function terrainShapingOf(ml: MlMap): TerrainShaping {
  return {
    ...demShaping.api,
    claim: () => {
      demShaping.attach(ml, [TERRAIN_SOURCE, HILLSHADE_SOURCE]);
      return demShaping.api.claim();
    },
  };
}
