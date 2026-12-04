// The ground under a venue, levelled: floors, walls and stairs stand at one height instead of following every bump of the elevation model
// (which in a station often holds ramps, pits and bits of the building itself). Uses the terrain shaping of the base (`map/dem-shaping.ts`).
import type { Map as MlMap } from 'maplibre-gl';
import type { LngLat } from '../../core/geo';
import type { ShapeGroup } from '../../ext/types';
import { sampleDem } from '../../map/dem-sample';
import { demShaping } from '../../map/dem-shaping';
import { SHAPE_M_PER_DEG } from '../../map/shape-dem';
import { terrainShapingOf } from '../../map/terrain-shaping';
import type { XY } from '../../render/roadgeom';
import { PAD_BLEND_M } from './measures';
import type { GroundOutline } from './outline';

export function median(values: readonly number[]): number | undefined {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return undefined;
  const m = v.length >> 1;
  return v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2;
}

/** the shape that levels the ground inside the rings to `z` */
export function venuePad(id: string, rings: readonly LngLat[][], z: number): ShapeGroup {
  const all = rings.flat();
  const anchor: [number, number] = [all[0]![0], all[0]![1]];
  const kx = SHAPE_M_PER_DEG * Math.cos((anchor[1] * Math.PI) / 180);
  const local = rings.map((r) => r.flatMap(([lng, lat]): XY => [(lng - anchor[0]) * kx, (lat - anchor[1]) * SHAPE_M_PER_DEG]));
  const dx = PAD_BLEND_M / kx, dy = PAD_BLEND_M / SHAPE_M_PER_DEG;
  const lngs = all.map((p) => p[0]), lats = all.map((p) => p[1]);
  return {
    id, anchor,
    sig: `${z.toFixed(2)}:${all.length}`,
    shapes: [],
    areas: [{ rings: local, z, blend: PAD_BLEND_M }],
    box: [Math.min(...lngs) - dx, Math.min(...lats) - dy, Math.max(...lngs) + dx, Math.max(...lats) + dy],
  };
}

/** Levels the ground under a venue as soon as the map shows terrain, until the returned function is called. */
export function levelGround(ml: MlMap, id: string, { rings, samples }: GroundOutline): () => void {
  if (!rings.length) return () => {};
  const abort = new AbortController();
  let release: (() => void) | undefined, started = false;
  const start = () => {
    if (started || !ml.getTerrain()) return;
    started = true;
    const shaping = terrainShapingOf(ml);
    release = shaping.claim();
    shaping.expect([venuePad(id, rings, 0).box]);
    sampleDem(samples, abort.signal).then((heights) => {
      const z = median(heights);
      if (abort.signal.aborted || z === undefined) return;
      shaping.set([venuePad(id, rings, z)]);
    }).catch((e) => {
      shaping.expect(null);
      if (!abort.signal.aborted) console.warn('[innen] ground', e);
    });
  };
  start();
  ml.on('terrain', start);
  return () => {
    abort.abort();
    ml.off('terrain', start);
    demShaping.remove([id]);
    release?.();
  };
}
