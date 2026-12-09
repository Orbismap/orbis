// Streets without a street photo: the roads of the basemap tiles (OpenFreeMap, source 'ofm') minus everything near a
// coverage line, drawn in red from zoom 14. Worked out from the tiles on screen, so it asks nothing of any server.
import type { FilterSpecification, GeoJSONSource, LayerSpecification } from 'maplibre-gl';
import type { LayerContext } from '../layers/types';
import { ON_TERRAIN } from './vectortiles';

type Line = [number, number][];

/** A road counts as photographed within this distance of a coverage line (map matching and GPS are not exact). */
const REACH_M = 18;
const STEP_M = 8;
/** Shorter stretches are corners and tile edges, not missing coverage. */
const MIN_GAP_M = 30;

/** The stretches of `roads` farther than `REACH_M` from every line of `covered`. */
export function coverageGaps(roads: readonly Line[], covered: readonly Line[]): Line[] {
  const lat = roads[0]?.[0]?.[1];
  if (lat === undefined) return [];
  const ky = 111_320;
  const kx = ky * Math.cos((lat * Math.PI) / 180);
  /** points every `STEP_M` along a line, the ends included */
  const sample = (line: Line): Line => {
    const out: Line = line.length ? [line[0]!] : [];
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1]!, line[i]!];
      const n = Math.max(1, Math.ceil(Math.hypot((b[0] - a[0]) * kx, (b[1] - a[1]) * ky) / STEP_M));
      for (let s = 1; s <= n; s++) out.push([a[0] + ((b[0] - a[0]) * s) / n, a[1] + ((b[1] - a[1]) * s) / n]);
    }
    return out;
  };
  const cell = (p: [number, number]) => [Math.floor((p[0] * kx) / REACH_M), Math.floor((p[1] * ky) / REACH_M)] as const;
  const grid = new Map<string, Line>();
  for (const line of covered) {
    for (const p of sample(line)) {
      const [x, y] = cell(p);
      const key = `${x}:${y}`;
      const at = grid.get(key);
      if (at) at.push(p);
      else grid.set(key, [p]);
    }
  }
  const near = (p: [number, number]) => {
    const [x, y] = cell(p);
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        if (grid.get(`${x + i}:${y + j}`)?.some((q) => Math.hypot((p[0] - q[0]) * kx, (p[1] - q[1]) * ky) <= REACH_M)) return true;
      }
    }
    return false;
  };
  const gaps: Line[] = [];
  for (const road of roads) {
    let run: Line = [];
    let length = 0;
    const close = () => {
      if (length >= MIN_GAP_M) gaps.push(run);
      run = [];
      length = 0;
    };
    for (const p of sample(road)) {
      if (near(p)) { close(); continue; }
      const last = run[run.length - 1];
      if (last) length += Math.hypot((p[0] - last[0]) * kx, (p[1] - last[1]) * ky);
      run.push(p);
    }
    close();
  }
  return gaps;
}

export const GAP_COLOR = '#FF4D4D';
export const GAP_ZOOM = 14;

/** Public streets for cars; service roads and private ones are left out, as Mapillary does. */
const ROADS = [
  'all',
  ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor'], true, false],
  ['!=', ['get', 'brunnel'], 'tunnel'],
  ['!=', ['get', 'access'], 'no'],
] as unknown as FilterSpecification;

const linesOf = (features: { geometry: GeoJSON.Geometry }[]): Line[] =>
  features.flatMap(({ geometry: g }) => (g.type === 'LineString' ? [g.coordinates as Line] : g.type === 'MultiLineString' ? (g.coordinates as Line[]) : []));

/** Keeps the red lines up to date while the map rests. `coverage` names the tile source and the lines that count. */
export function gapLines(ctx: LayerContext, coverage: { source: string; filter(): FilterSpecification }): () => void {
  const ml = ctx.map.ml;
  const id = `${ctx.id}.gaps`;
  const source = `${id}-src`;
  let drawn = '';
  const data = (gaps: Line[]): GeoJSON.Feature => ({ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: gaps } });
  ctx.map.addSource(source, { type: 'geojson', data: data([]) });
  ctx.map.addLayer({
    id, type: 'line', source, minzoom: GAP_ZOOM,
    layout: { 'line-cap': 'round', 'line-join': 'round', 'line-elevation-profile': ON_TERRAIN },
    paint: { 'line-color': GAP_COLOR, 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 1.5, 18, 5], 'line-opacity': 0.85, 'line-depth-occlusion-factor': 0 },
  } as unknown as LayerSpecification, 'top');

  const update = () => {
    // a tile still on its way would look like a street without photos
    if (ml.getZoom() < GAP_ZOOM || !ml.getSource(coverage.source) || !ml.getSource('ofm') || !ml.isSourceLoaded(coverage.source) || !ml.isSourceLoaded('ofm')) return;
    const roads = linesOf(ml.querySourceFeatures('ofm', { sourceLayer: 'transportation', filter: ROADS }));
    const covered = linesOf(ml.querySourceFeatures(coverage.source, { sourceLayer: 'sequence', filter: coverage.filter() }));
    const gaps = coverageGaps(roads, covered);
    const key = JSON.stringify(gaps);
    if (key === drawn) return; // setting the same data again would wake the map for ever
    drawn = key;
    (ml.getSource(source) as GeoJSONSource | undefined)?.setData(data(gaps));
  };
  ml.on('idle', update);
  update();

  return () => {
    ml.off('idle', update);
    ctx.map.remove({ layers: [id], sources: [source] });
  };
}
