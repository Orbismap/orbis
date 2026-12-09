// Walk mode: first person on the Erkunden map. The camera is a pair of eyes 1.7 m above the feet; MapLibre draws the
// world as always (terrain, buildings, the 3D trees of the map), this file only moves the camera, stops it at walls and
// trunks and lets it jump, fly and stand on roofs. Input: keys here, mouse and finger through `look`, `press` and the
// stick (WalkLayout.tsx).
import { effect } from '@preact/signals';
import type { Map as MlMap } from 'maplibre-gl';
import { modeForBasemap } from '../../map/basemaps';
import { MASKED_BUILDINGS_SOURCE_ID, MIN_HEIGHT_M, OFM_BUILDINGS_SOURCE_ID, TILT_FULL_DEG } from '../../map/buildings-tilt';
import { POI_LAYER_ID, poiDotsId } from '../../map/poi';
import { mapEngine } from '../../state/ui';
import { activeBasemap } from '../../state/view';
import { walkActive, walkFlying, walkFov, walkSpeed, walkStick } from '../../state/walk';
import { toast } from '../../ui/toast';
import { atHeight, distanceM, eyeCamera, floorAt, footprint, freeSpot, offsetBy, trunkRadius, walkTo, walkView, type Footprint, type Obstacles, type Trunk } from './geometry';
import { doubleTap, moveVertical, wheelSpeed, type Vertical } from './motion';

const EYE_M = 1.7;
const WALK_MS = 2.8;
const RUN_MS = 9;
const FLY_MS = 12;
const FLY_FAST_MS = 40;
const FLY_MAX_M = 400;
/** How fast the speed follows the keys (1/s): about a quarter second to start and to stop. */
const ACCEL = 10;
const BODY_M = 0.6;
// below this tilt the map flattens its buildings (buildings-tilt.ts)
const MIN_PITCH = TILT_FULL_DEG;
const MAX_PITCH = 115;
const START_PITCH = 88;
const FOV_STEP = 10;
const FOV_MIN = 26;
const FOV_MAX = 100;
/** Obstacles this close (m) are checked; they are read again after this much walking (m). */
const NEAR_M = 90;
const RESCAN_M = 25;
/** Source of the layer `baeume`, which the Erkunden map always has on. */
const TREES_SOURCE = 'baeume-src';
/** Place names stand in front of the view at eye height. */
const HIDDEN_LAYERS = [POI_LAYER_ID, poiDotsId(POI_LAYER_ID), 'landmark-badges'];
const BUILDING_SOURCES = [OFM_BUILDINGS_SOURCE_ID, MASKED_BUILDINGS_SOURCE_ID];

const FORWARD = ['KeyW', 'ArrowUp'];
const BACK = ['KeyS', 'ArrowDown'];
const LEFT = ['KeyA'];
const RIGHT = ['KeyD'];
const TURN_LEFT = ['KeyQ', 'ArrowLeft'];
const TURN_RIGHT = ['KeyE', 'ArrowRight'];
const JUMP = ['Space'];
const SHIFT = ['ShiftLeft', 'ShiftRight'];

interface Walk { stop(): void; look(dBearing: number, dPitch: number): void; press(code: string): void; release(code: string): void }
let current: Walk | undefined;

export function startWalk(): void {
  const engine = mapEngine.peek();
  if (current || !engine) return;
  if (modeForBasemap(activeBasemap.peek()) !== 'erkunden') return void toast('Laufen geht auf der Karte „Erkunden“.');
  current = begin(engine.ml, engine.holdCamera());
  walkActive.value = true;
}
export const stopWalk = () => current?.stop();
/** Turns the head, in degrees. */
export const look = (dBearing: number, dPitch: number) => current?.look(dBearing, dPitch);
/** A key, or an on-screen button that stands for one, goes down or up. */
export const press = (code: string) => current?.press(code);
export const release = (code: string) => current?.release(code);
/** One step wider (1) or narrower (-1). */
export const stepFov = (dir: 1 | -1) => void (walkFov.value = Math.max(FOV_MIN, Math.min(FOV_MAX, walkFov.peek() + dir * FOV_STEP)));
export const scrollSpeed = (delta: number, inLines: boolean) => void (walkSpeed.value = wheelSpeed(walkSpeed.peek(), delta, inLines));

function readObstacles(ml: MlMap, at: { lng: number; lat: number }, ground: number): Obstacles {
  const buildings: Footprint[] = [];
  for (const id of BUILDING_SOURCES) {
    if (!ml.getSource(id)) continue;
    for (const f of ml.querySourceFeatures(id, { sourceLayer: 'building' })) {
      const p = f.properties ?? {};
      // outlines that have parts are not drawn, their parts are
      if (p.hide_3d) continue;
      const g = f.geometry;
      const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
      for (const rings of polys) {
        const fp = footprint(rings as number[][][]);
        if (!fp) continue;
        const closest = { lng: Math.max(fp.minX, Math.min(fp.maxX, at.lng)), lat: Math.max(fp.minY, Math.min(fp.maxY, at.lat)) };
        if (distanceM(at, closest) > NEAR_M) continue;
        // the heights the map draws (buildings-tilt.ts), from the ground in the middle of the house
        const base = ml.queryTerrainElevation([(fp.minX + fp.maxX) / 2, (fp.minY + fp.maxY) / 2]) ?? ground;
        const from = Number(p.render_min_height) || 0;
        const height = p.render_height === undefined ? 9 : Number(p.render_height) || 0;
        buildings.push({ ...fp, bottom: from ? base + from : -Infinity, top: base + MIN_HEIGHT_M + height });
      }
    }
  }
  const trees: Trunk[] = [];
  if (ml.getSource(TREES_SOURCE)) {
    for (const f of ml.querySourceFeatures(TREES_SOURCE, { sourceLayer: 'trees' })) {
      if (f.geometry.type !== 'Point') continue;
      const [lng, lat] = f.geometry.coordinates as [number, number];
      const height = Number(f.properties?.height) || undefined;
      if (distanceM(at, { lng, lat }) <= NEAR_M) trees.push({ lng, lat, r: trunkRadius(height), top: ground + (height ?? 9) });
    }
  }
  return { buildings, trees };
}

function begin(ml: MlMap, release: () => void): Walk {
  const before = { zoom: ml.getZoom(), maxZoom: ml.getMaxZoom(), clamped: ml.getCenterClampedToGround(), fov: ml.getVerticalFieldOfView(), nearFar: ml.getNearFarZ() };
  const center = ml.getCenter();
  let pos = { lng: center.lng, lat: center.lat };
  let bearing = ml.getBearing();
  let pitch = START_PITCH;
  let ground = ml.queryTerrainElevation(center) ?? 0;
  let body: Vertical = { feet: ground, vy: 0, flying: false, grounded: true };
  let eye = ground + EYE_M;
  let sprint = false;
  const tapped = doubleTap();
  let velocity = { east: 0, north: 0 };
  let obstacles: Obstacles = { buildings: [], trees: [] };
  let scannedAt: { lng: number; lat: number } | undefined;
  let moved = false;
  let drawn = '';
  let raf = 0;
  let last = performance.now();
  let scanTimer: ReturnType<typeof setTimeout> | undefined;
  const down = new Set<string>();

  ml.stop();
  const keyboardOn = ml.keyboard.isEnabled();
  ml.keyboard.disable();
  ml.setCenterClampedToGround(false);
  ml.setMaxZoom(22);
  ml.setMaxPitch(MAX_PITCH);
  const hidden = HIDDEN_LAYERS.filter((id) => ml.getLayer(id) && ml.getLayoutProperty(id, 'visibility') !== 'none');
  for (const id of hidden) ml.setLayoutProperty(id, 'visibility', 'none');

  const scan = () => {
    scannedAt = pos;
    obstacles = readObstacles(ml, pos, ground);
    // started inside a house: step outside, as long as the player has not moved yet
    if (!moved && obstacles.buildings.length) pos = freeSpot(pos, atHeight(obstacles, ground, ground + EYE_M), BODY_M);
  };
  /** New tiles: read again, once for a burst of them. */
  const onData = (e: { sourceId?: string }) => {
    if (!e.sourceId || (e.sourceId !== TREES_SOURCE && !BUILDING_SOURCES.includes(e.sourceId))) return;
    scanTimer ??= setTimeout(() => ((scanTimer = undefined), scan()), 300);
  };
  ml.on('sourcedata', onData);

  const held = (codes: string[]) => (codes.some((c) => down.has(c)) ? 1 : 0);
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    bearing += (held(TURN_RIGHT) - held(TURN_LEFT)) * 100 * dt;

    // wanted velocity from keys and stick, relative to where the head points
    const fwd = held(FORWARD) - held(BACK) + walkStick.forward;
    const side = held(RIGHT) - held(LEFT) + walkStick.strafe;
    const len = Math.max(1, Math.hypot(fwd, side));
    // a double tap on forward sprints until forward is let go; on foot Shift runs as well (in flight it sinks)
    sprint &&= !!held(FORWARD);
    const speed = (body.flying ? (sprint ? FLY_FAST_MS : FLY_MS) : sprint || held(SHIFT) ? RUN_MS : WALK_MS) * walkSpeed.peek();
    const sin = Math.sin((bearing * Math.PI) / 180);
    const cos = Math.cos((bearing * Math.PI) / 180);
    const follow = 1 - Math.exp(-ACCEL * dt);
    velocity.east += (((fwd * sin + side * cos) / len) * speed - velocity.east) * follow;
    velocity.north += (((fwd * cos - side * sin) / len) * speed - velocity.north) * follow;

    if (Math.hypot(velocity.east, velocity.north) > 0.05) {
      moved = true;
      if (!scannedAt || distanceM(pos, scannedAt) > RESCAN_M) scan();
      pos = walkTo(pos, offsetBy(pos, velocity.east * dt, velocity.north * dt), atHeight(obstacles, body.feet, body.feet + EYE_M), BODY_M);
    } else velocity = { east: 0, north: 0 };

    ground = ml.queryTerrainElevation([pos.lng, pos.lat]) ?? ground;
    const lift = { up: !!held(JUMP), down: !!held(SHIFT), fast: sprint, scale: walkSpeed.peek() };
    body = moveVertical(body, lift, floorAt(pos, obstacles, body.feet, ground), ground + FLY_MAX_M, dt);
    walkFlying.value = body.flying;
    // on foot the eyes follow softly (steps in the elevation model do not jerk the picture), in the air exactly
    const target = body.feet + EYE_M;
    eye = body.grounded && Math.abs(target - eye) < 1 ? eye + (target - eye) * (1 - Math.exp(-8 * dt)) : target;

    const height = ml.getContainer().clientHeight;
    const key = [pos.lng.toFixed(7), pos.lat.toFixed(7), eye.toFixed(2), bearing.toFixed(2), pitch.toFixed(2), height, walkFov.peek()].join();
    if (key === drawn) return; // standing still: no camera events, the map comes to rest
    drawn = key;
    if (Math.abs(ml.getVerticalFieldOfView() - walkFov.peek()) > 0.01) ml.setVerticalFieldOfView(walkFov.peek());
    const { zoom, nearZ, farZ } = walkView(eye - ground, pos.lat, height, ml.getVerticalFieldOfView());
    ml.setNearFarZ({ nearZ, farZ });
    const camera = eyeCamera(pos, eye, bearing, pitch, zoom, height, ml.getVerticalFieldOfView());
    ml.jumpTo({ ...camera, padding: { top: 0, bottom: 0, left: 0, right: 0 } }, { walking: true });
  };
  scan();
  raf = requestAnimationFrame(frame);

  // while walking the keys belong to the player: the app's shortcuts (G, J, 1–9, space …) stay quiet
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.key === 'Tab' || e.key === 'Enter') return;
    if ((e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"]')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') return stop();
    if (!e.repeat) pressKey(e.code);
  };
  const pressKey = (code: string) => {
    down.add(code);
    const twice = tapped(code, performance.now());
    if (code === 'Space') {
      moved = true;
      // as in Minecraft: twice jump takes off, twice again lets go
      if (twice) body = { ...body, flying: !body.flying, vy: 0, grounded: false };
    } else if (twice && FORWARD.includes(code)) sprint = true;
  };
  const onKeyUp = (e: KeyboardEvent) => down.delete(e.code);
  const onBlur = () => down.clear();
  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('blur', onBlur);

  // another map takes over: the walk ends
  const unwatch = effect(() => {
    if (modeForBasemap(activeBasemap.value) !== 'erkunden') queueMicrotask(stop);
  });

  function stop() {
    if (!current) return;
    current = undefined;
    cancelAnimationFrame(raf);
    clearTimeout(scanTimer);
    unwatch();
    ml.off('sourcedata', onData);
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('blur', onBlur);
    if (document.pointerLockElement) document.exitPointerLock();
    walkStick.forward = walkStick.strafe = 0;
    walkFlying.value = false;
    for (const id of hidden) if (ml.getLayer(id)) ml.setLayoutProperty(id, 'visibility', 'visible');
    // back to a view from above the spot
    ml.setCenterClampedToGround(before.clamped);
    ml.setVerticalFieldOfView(before.fov);
    ml.setNearFarZ(before.nearFar);
    ml.jumpTo({ center: [pos.lng, pos.lat], elevation: ground, zoom: Math.max(16, Math.min(18, before.zoom)), pitch: 60, bearing });
    ml.setMaxZoom(before.maxZoom);
    if (keyboardOn) ml.keyboard.enable();
    release();
    walkActive.value = false;
  }

  return {
    stop,
    press: pressKey,
    release: (code) => void down.delete(code),
    look(dBearing, dPitch) {
      bearing += dBearing;
      pitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, pitch + dPitch));
    },
  };
}
