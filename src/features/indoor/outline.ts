// The outline of what of a venue stands on the ground, and the places along it where the terrain is asked for its height. Pure.
import { simplifyLine, type LngLat } from '../../core/geo';
import { storeyOf, type IndoorModel } from './build';
import { PAD_SAMPLE_M } from './measures';

const OUTLINE_TOL_M = 1;

export interface GroundOutline {
  rings: LngLat[][];
  samples: LngLat[];
}

/** The floor of the lowest level from 0 up, rings in lng/lat; empty for a venue below ground only. */
export function groundOutline(model: IndoorModel): LngLat[][] {
  const level = model.levels.find((l) => l >= 0);
  if (level === undefined) return [];
  return storeyOf(model, level).floor.map((poly) => simplifyLine(poly[0]!, OUTLINE_TOL_M).map((p) => model.frame.from(p)));
}

/** places along the rings, about every `PAD_SAMPLE_M` metres */
export function outlineSamples(model: IndoorModel, rings: readonly LngLat[][]): LngLat[] {
  const out: LngLat[] = [];
  for (const ring of rings) {
    const pts = ring.map(model.frame.to);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!, b = pts[i]!;
      const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / PAD_SAMPLE_M));
      for (let k = 0; k < n; k++) out.push(model.frame.from([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]));
    }
  }
  return out;
}
