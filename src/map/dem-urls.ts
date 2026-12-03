/** Tile-URL für die raster-dem-Quelle */
export const DEM_TILES = 'orbis-dem://{z}/{x}/{y}';
/**
 * Dieselben Kacheln, vom Gelände der 3D-Brücken geformt (`dem-shaping.ts`). Eine eigene URL, damit geformte und rohe Kacheln sich in keinem
 * Cache vermischen; `v` ist die Formversion: sie steigt, wenn sich ändert, was die Formen aus einer Kachel machen.
 */
export const SHAPE_VERSION = 4;
export const DEM_TILES_SHAPED = `orbis-dem-shaped://{z}/{x}/{y}?v=${SHAPE_VERSION}`;
