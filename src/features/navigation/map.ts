// Navigation on the map: the route line (what is still ahead), the alternatives while previewing, the vehicle, cameras
// ahead, and the camera that follows. Everything goes through the public MapEngine; the sources stay and are only given
// new data, because a position fix arrives several times a second.
import { effect, signal } from '@preact/signals';
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl';
import type { Feature, FeatureCollection } from 'geojson';
import { navAlong, navCameras, navChoice, navDest, navFollow, navNight, navPhase, navPos, navProgress, navRoute, navRoutes, navSimulating } from '../../state/navigation';
import { ensureIcons } from '../../render/icons';
import { mapEngine } from '../../state/ui';
import { cameraPlan, remainingLine } from './guide';

/** Wide screens and a phone held sideways put the HUD in a column on the left: the map keeps the rest. */
export const COLUMN_QUERY = '(min-width: 900px), (orientation: landscape) and (max-height: 520px)';
export const COLUMN_W = 392;
const columnLayout = () => window.matchMedia(COLUMN_QUERY).matches;

const ROUTE = 'ui-nav-route';
const VEHICLE = 'ui-nav-vehicle';
const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };

// day: strong blue, night: cyan (the two lines of the Google screenshots)
const LINE = { day: '#2352f5', night: '#3fd0ff' };

function install(ml: MlMap, addLayer: (spec: never) => void, addSource: (id: string, s: never) => void): void {
  ensureIcons(ml, ['arrow', 'camera']);
  addSource(ROUTE, { type: 'geojson', data: empty } as never);
  addSource(VEHICLE, { type: 'geojson', data: empty } as never);
  const line = ['==', ['geometry-type'], 'LineString'];
  const L = (spec: object) => addLayer(spec as never);
  L({ id: 'ui-nav-alt', type: 'line', source: ROUTE, filter: ['all', line, ['==', ['get', 'role'], 'alt']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#8a97ab', 'line-width': 6, 'line-opacity': 0.9 } });
  L({ id: 'ui-nav-casing', type: 'line', source: ROUTE, filter: ['all', line, ['==', ['get', 'role'], 'route']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': 'rgba(8,14,26,0.55)', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 9, 18, 24] } });
  L({ id: 'ui-nav-line', type: 'line', source: ROUTE, filter: ['all', line, ['==', ['get', 'role'], 'route']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': LINE.night, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 5, 18, 16] } });
  L({ id: 'ui-nav-cam', type: 'circle', source: ROUTE, filter: ['has', 'cam'], paint: { 'circle-radius': 11, 'circle-color': ['match', ['get', 'cam'], 'mobile', '#E5322D', '#FFB020'], 'circle-stroke-color': '#0B1220', 'circle-stroke-width': 2, 'circle-pitch-alignment': 'viewport' } });
  L({ id: 'ui-nav-cam-glyph', type: 'symbol', source: ROUTE, filter: ['has', 'cam'], layout: { 'icon-image': 'camera', 'icon-size': 0.5, 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-pitch-alignment': 'viewport' }, paint: { 'icon-color': '#0B1220' } });
  L({ id: 'ui-nav-end', type: 'circle', source: ROUTE, filter: ['==', ['get', 'role'], 'end'], paint: { 'circle-radius': 9, 'circle-color': '#ff4d4d', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3, 'circle-pitch-alignment': 'viewport' } });
  L({ id: 'ui-nav-start', type: 'circle', source: ROUTE, filter: ['==', ['get', 'role'], 'start'], paint: { 'circle-radius': 7, 'circle-color': '#ffffff', 'circle-stroke-color': '#2b8cf0', 'circle-stroke-width': 3, 'circle-pitch-alignment': 'viewport' } });
  // the vehicle lies on the road: a soft disc and an arrow, both flat on the map (they tilt with it)
  L({ id: 'ui-nav-disc', type: 'circle', source: VEHICLE, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 12, 18, 26], 'circle-color': 'rgba(63,160,255,0.28)', 'circle-stroke-color': 'rgba(255,255,255,0.85)', 'circle-stroke-width': 2, 'circle-pitch-alignment': 'map' } });
  L({ id: 'ui-nav-puck', type: 'symbol', source: VEHICLE, layout: { 'icon-image': 'arrow', 'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.5, 18, 0.9], 'icon-rotate': ['get', 'heading'], 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true }, paint: { 'icon-color': '#ffffff', 'icon-halo-color': '#1d6fe0', 'icon-halo-width': 2.5 } });
}

const feature = (geometry: Feature['geometry'], properties: Record<string, unknown>): Feature => ({ type: 'Feature', properties, geometry });

/** Route, alternatives, markers and the vehicle; the follow camera and the day/night map. Returns the stop function. */
export function startNavigationMap(): () => void {
  /** The map once the layers are in; effects that draw read it, so they run again when it arrives. */
  const readyMl = signal<MlMap | undefined>(undefined);
  let wasBasemap: ReturnType<NonNullable<typeof mapEngine.value>['getBasemap']> | undefined;

  // the layers are added when the navigation is first opened: plain Karten sessions never get them
  const stopInstall = effect(() => {
    const e = mapEngine.value;
    if (!e || navPhase.value === 'idle' || readyMl.peek()) return;
    void e.ready.then(() => {
      if (readyMl.peek()) return;
      install(e.ml, (spec) => e.addLayer(spec, 'top'), (id, s) => e.addSource(id, s));
      // a drag, a pinch or a turn by hand lets go of the vehicle; the compass button takes it back
      const letGo = (ev: { originalEvent?: unknown }) => ev.originalEvent && navPhase.peek() === 'driving' && (navFollow.value = false);
      for (const t of ['dragstart', 'rotatestart', 'pitchstart', 'zoomstart'] as const) e.ml.on(t, letGo);
      readyMl.value = e.ml;
    });
  });

  const setData = (ml: MlMap, id: string, fc: FeatureCollection) => (ml.getSource(id) as GeoJSONSource | undefined)?.setData(fc);

  // the route: the chosen one (from the vehicle on, while driving), and the alternatives while previewing
  const stopRoute = effect(() => {
    const phase = navPhase.value;
    const st = navRoutes.value;
    const route = navRoute.value;
    const along = navAlong.value;
    const cams = navCameras.value;
    const dest = navDest.value;
    const ready = readyMl.value;
    if (!ready) return;
    const features: Feature[] = [];
    if (phase === 'preview' && st.status === 'ok') {
      st.routes.forEach((r, i) => i !== navChoice.value && features.push(feature({ type: 'LineString', coordinates: r.coords }, { role: 'alt' })));
    }
    if (route && (phase === 'preview' || phase === 'driving')) {
      features.push(feature({ type: 'LineString', coordinates: phase === 'driving' ? remainingLine(route, along) : route.coords }, { role: 'route' }));
      features.push(feature({ type: 'Point', coordinates: route.coords[route.coords.length - 1]! }, { role: 'end' }));
      if (phase === 'preview') features.push(feature({ type: 'Point', coordinates: route.coords[0]! }, { role: 'start' }));
      if (phase === 'driving') for (const c of cams) if (c.kind) features.push(feature({ type: 'Point', coordinates: [c.lng, c.lat] }, { cam: c.kind, id: c.id }));
    } else if (phase === 'arrived' && dest) features.push(feature({ type: 'Point', coordinates: [dest.lng, dest.lat] }, { role: 'end' }));
    setData(ready, ROUTE, { type: 'FeatureCollection', features });
  });

  const stopVehicle = effect(() => {
    const p = navPos.value;
    const phase = navPhase.value;
    const ready = readyMl.value;
    if (!ready) return;
    setData(ready, VEHICLE, p && phase === 'driving' ? { type: 'FeatureCollection', features: [feature({ type: 'Point', coordinates: [p.lng, p.lat] }, { heading: p.heading })] } : empty);
  });

  // line colour by day and night
  const stopTheme = effect(() => {
    const night = navNight.value;
    const ready = readyMl.value;
    if (ready?.getLayer('ui-nav-line')) {
      ready.setPaintProperty('ui-nav-line', 'line-color', night ? LINE.night : LINE.day);
      // the outline: dark on the dark map, a deep blue on the light one
      ready.setPaintProperty('ui-nav-casing', 'line-color', night ? 'rgba(8,14,26,0.55)' : 'rgba(16,36,150,0.45)');
    }
  });

  // the map itself: light by day, dark by night, put back afterwards
  const stopBasemap = effect(() => {
    const e = mapEngine.value;
    const phase = navPhase.value;
    const night = navNight.value;
    if (!e) return;
    if (phase === 'idle') {
      if (wasBasemap) e.setBasemap(wasBasemap);
      wasBasemap = undefined;
      return;
    }
    wasBasemap ??= e.getBasemap();
    e.setBasemap(night ? 'orbis-dark' : 'orbis-light');
  });

  // preview: the whole route in view, next to the card
  const stopFit = effect(() => {
    const route = navRoute.value;
    const phase = navPhase.value;
    const e = mapEngine.value;
    if (!e || phase !== 'preview' || !route) return;
    let w = 180, s = 90, ea = -180, n = -90;
    for (const [x, y] of route.coords) (w = Math.min(w, x), ea = Math.max(ea, x), s = Math.min(s, y), n = Math.max(n, y));
    const col = columnLayout();
    e.ml.fitBounds([w, s, ea, n], { padding: col ? { top: 80, bottom: 80, right: 80, left: COLUMN_W + 60 } : { top: 110, bottom: 430, left: 40, right: 40 }, pitch: 0, bearing: 0, maxZoom: 16, duration: 900 });
  });

  // driving: behind the vehicle, tilted, the vehicle in the lower part of the map
  let lastAt = 0;
  const stopFollow = effect(() => {
    const e = mapEngine.value;
    const p = navPos.value;
    const prog = navProgress.value;
    const route = navRoute.peek();
    const follow = navFollow.value;
    const sim = navSimulating.peek();
    if (!e || !p || !route || navPhase.peek() !== 'driving' || !follow) return;
    const ml = e.ml;
    const plan = cameraPlan(p.speed, prog?.toStep ?? 1000, !!prog?.step.lanes, route.mode);
    const now = performance.now();
    const dt = lastAt ? Math.min(1000, now - lastAt) : 600;
    lastAt = now;
    const cur = ml.getBearing();
    let d = ((p.heading - cur + 540) % 360) - 180; // the short way round
    d *= 0.4;
    const h = ml.getContainer().clientHeight;
    ml.easeTo({
      center: [p.lng, p.lat],
      bearing: cur + d,
      pitch: plan.pitch,
      zoom: plan.zoom,
      duration: sim ? Math.max(120, dt) : Math.max(300, dt),
      easing: (t) => t,
      padding: { top: Math.round(h * 0.36), left: columnLayout() ? COLUMN_W : 0, bottom: 0, right: 0 },
    });
  });

  // trip over: level the map again
  let before: typeof navPhase.value = navPhase.peek();
  const stopLevel = effect(() => {
    const phase = navPhase.value;
    const e = mapEngine.peek();
    const was = before;
    before = phase;
    if (!e) return;
    if ((was === 'driving' || was === 'preview') && (phase === 'arrived' || phase === 'idle' || phase === 'search')) {
      lastAt = 0;
      e.ml.easeTo({ pitch: 0, bearing: 0, padding: { top: 0, left: 0, bottom: 0, right: 0 }, duration: 800 });
    }
  });

  return () => (stopInstall(), stopRoute(), stopVehicle(), stopTheme(), stopBasemap(), stopFit(), stopFollow(), stopLevel());
}
