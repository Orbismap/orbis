// Test of the MapLibre fork (alexwohlbruck/maplibre-gl-js, docs/BRUECKEN-PLAN.md phase 0b): with `?forkprobe` in the URL a red line
// runs east along the Spree at the Fernsehturm. It floats 10 m over the terrain at its west end, lies on the ground in the middle and
// runs 9 m under it at its east end (`line-elevation-profile`, relative runs). Without the fork the whole line lies flat on the ground.
// Only for the test branch: not to be merged as it is.
import type { Map as MlMap } from 'maplibre-gl';

const SOURCE = 'fork-probe';
const LAYER = 'fork-probe-line';
const LAT = 52.519;
const [W, MID_A, MID_B, E] = [13.4, 13.4015, 13.403, 13.4045];

/** one relative run: `~` then lng, lat (1e-7°) and height (dm), later points as lng/lat deltas */
function run(from: number, to: number, dm: number): string {
  const [x0, x1, y] = [Math.round(from * 1e7), Math.round(to * 1e7), Math.round(LAT * 1e7)];
  return `~${x0},${y},${dm},${x1 - x0},0,${dm}`;
}

export function installForkProbe(ml: MlMap): void {
  if (!new URLSearchParams(location.search).has('forkprobe')) return;
  const profile = `${run(W, MID_A, 100)};${run(MID_B, E, -90)}`;
  const add = () => {
    if (!ml.isStyleLoaded() || ml.getLayer(LAYER)) return;
    ml.addSource(SOURCE, {
      type: 'geojson',
      data: { type: 'Feature', properties: { elevation: profile }, geometry: { type: 'LineString', coordinates: [[W, LAT], [MID_A, LAT], [MID_B, LAT], [E, LAT]] } },
    });
    ml.addLayer({
      id: LAYER,
      type: 'line',
      source: SOURCE,
      layout: { 'line-cap': 'round', 'line-join': 'round', 'line-elevation-profile': ['get', 'elevation'] } as never,
      paint: { 'line-color': '#e0245e', 'line-width': 8 },
    });
    console.info('[fork-probe] line added; maplibre', (ml as unknown as { version?: string }).version ?? '');
  };
  add();
  ml.on('styledata', add);
}
