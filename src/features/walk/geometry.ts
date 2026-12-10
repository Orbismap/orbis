// Pure part of the walk mode: where the camera stands and what stops the player. No map, no DOM.
// Coordinates are lng/lat in degrees; lengths in metres.

export interface LngLat { lng: number; lat: number }
/** A building: outer ring first, then courtyards, each ring [lng, lat][]; with its bounding box for a quick reject. */
export interface Footprint { rings: number[][][]; minX: number; minY: number; maxX: number; maxY: number; /** underside and roof, metres above sea level */ bottom: number; top: number }
export interface Trunk { lng: number; lat: number; /** blocking radius in metres, without the player's body */ r: number; top?: number }
export interface Obstacles { buildings: Footprint[]; trees: Trunk[] }

const M_PER_DEG_LAT = 110_574;
const M_PER_DEG_LNG_EQ = 111_320;
const EARTH_M = 40_075_016.686;
const rad = (d: number) => (d * Math.PI) / 180;
const mPerDegLng = (lat: number) => M_PER_DEG_LNG_EQ * Math.cos(rad(lat));

export const distanceM = (a: LngLat, b: LngLat) => Math.hypot((a.lng - b.lng) * mPerDegLng(a.lat), (a.lat - b.lat) * M_PER_DEG_LAT);

/** The point `east` and `north` metres from `p`. */
export const offsetBy = (p: LngLat, east: number, north: number): LngLat => ({ lng: p.lng + east / mPerDegLng(p.lat), lat: p.lat + north / M_PER_DEG_LAT });

/** MapLibre's camera stands this far from its centre, in pixels: it depends on the view height and the field of view only. */
const cameraPx = (viewHeightPx: number, fovDeg: number) => (0.5 * viewHeightPx) / Math.tan(rad(fovDeg) / 2);
/** The same distance in metres at a zoom. */
const cameraM = (zoom: number, lat: number, viewHeightPx: number, fovDeg: number) => (cameraPx(viewHeightPx, fovDeg) * EARTH_M * Math.cos(rad(lat))) / (512 * 2 ** zoom);
/** The point `metres` from `p` towards `bearing`; negative goes back. */
const along = (p: LngLat, bearing: number, metres: number) => offsetBy(p, metres * Math.sin(rad(bearing)), metres * Math.cos(rad(bearing)));

/**
 * MapLibre camera that puts the eye exactly at `eyeAlt` above `eye`. MapLibre describes a camera by the point it looks at, so
 * that point is placed on the line of sight, as far away as the wanted zoom says: the zoom stays the same at every tilt (also
 * above the horizon), and with it the level of detail and the near plane.
 */
export function eyeCamera(eye: LngLat, eyeAlt: number, bearing: number, pitch: number, zoom: number, viewHeightPx: number, fovDeg: number) {
  // the metres per pixel are those at the centre, which depends on them: one correction pass is plenty at these distances
  let center = eye;
  let distance = 0;
  for (let pass = 0; pass < 2; pass++) {
    distance = cameraM(zoom, center.lat, viewHeightPx, fovDeg);
    center = along(eye, bearing, distance * Math.sin(rad(pitch)));
  }
  return { center, elevation: eyeAlt - distance * Math.cos(rad(pitch)), zoom, bearing, pitch };
}

/**
 * Where the eyes are when the walk starts: where the map's camera is, `height` metres above the ground at its centre. From
 * further up than `maxHeight` they come down the line of sight, so that the same spot stays in the middle of the view.
 */
export function eyeOfCamera(center: LngLat, zoom: number, bearing: number, pitch: number, viewHeightPx: number, fovDeg: number, maxHeight: number) {
  const distance = cameraM(zoom, center.lat, viewHeightPx, fovDeg);
  const height = Math.min(maxHeight, distance * Math.cos(rad(pitch)));
  return { pos: along(center, bearing, -height * Math.tan(rad(pitch))), height };
}

/** The reverse, for the way out: the map view whose camera is at the eyes, or behind them where the map cannot zoom that close. */
export function viewFromEye(eye: LngLat, height: number, bearing: number, pitch: number, viewHeightPx: number, fovDeg: number, maxZoom: number) {
  const center = along(eye, bearing, height * Math.tan(rad(pitch)));
  const zoom = Math.log2(cameraM(0, center.lat, viewHeightPx, fovDeg) / (height / Math.cos(rad(pitch))));
  return { center, zoom: Math.min(maxZoom, zoom), bearing, pitch };
}

/** How far ahead the camera's centre is wanted (m). The map fades the ground out from 2.5 to 5 times that distance. */
const LOOK_M = 600;
/** Not further out than this zoom, or the map drops details such as road markings. */
const LOOK_MIN_ZOOM = 15.6;

/**
 * Zoom and clip planes of the walking camera, `height` metres above the ground: a centre far ahead keeps the map's fade far
 * away, and planes set by hand (in pixels, as MapLibre counts them) still let the camera stand right in front of a wall.
 */
export function walkView(height: number, lat: number, viewHeightPx: number, fovDeg: number) {
  const metres = (zoom: number) => cameraM(zoom, lat, viewHeightPx, fovDeg);
  // from high up the centre has to be further away still, and only then the zoom goes lower
  const lowest = LOOK_MIN_ZOOM - Math.log2(Math.max(1, height / 300));
  const zoom = Math.max(lowest, Math.log2(metres(0) / Math.max(LOOK_M, 2 * height)));
  const pxPerM = cameraPx(viewHeightPx, fovDeg) / metres(zoom);
  return { zoom, nearZ: Math.max(0.6, height / 60) * pxPerM, farZ: Math.max(6000, 10 * metres(zoom)) * pxPerM };
}

export function footprint(rings: number[][][], bottom = -Infinity, top = Infinity): Footprint | undefined {
  const outer = rings[0];
  if (!outer || outer.length < 3) return undefined;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of outer) {
    if (x! < minX) minX = x!;
    if (x! > maxX) maxX = x!;
    if (y! < minY) minY = y!;
    if (y! > maxY) maxY = y!;
  }
  return { rings, minX, minY, maxX, maxY, bottom, top };
}

/** Even-odd ray test of one ring. */
function inRing(x: number, y: number, ring: readonly number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi! > y !== yj! > y && x < ((xj! - xi!) * (y - yi!)) / (yj! - yi!) + xi!) inside = !inside;
  }
  return inside;
}

/** Inside the outline: in the outer ring and in none of the courtyards. */
const covers = (f: Footprint, p: LngLat) => p.lng >= f.minX && p.lng <= f.maxX && p.lat >= f.minY && p.lat <= f.maxY
  && inRing(p.lng, p.lat, f.rings[0]!) && !f.rings.slice(1).some((hole) => inRing(p.lng, p.lat, hole));

export const insideBuilding = (p: LngLat, o: Obstacles): boolean => o.buildings.some((f) => covers(f, p));

/** What is this much above the feet is stepped onto, not walked into. */
export const STEP_M = 0.5;

/** What stands in the way of a body from `feet` to `head`: not what it is above, nor what hangs over its head. */
export const atHeight = (o: Obstacles, feet: number, head: number): Obstacles => ({
  buildings: o.buildings.filter((f) => f.top > feet + STEP_M && f.bottom < head),
  trees: o.trees.filter((t) => (t.top ?? Infinity) > feet + STEP_M),
});

/** What the feet can stand on at `p`: the ground, or the highest roof they are not below. */
export const floorAt = (p: LngLat, o: Obstacles, feet: number, ground: number): number =>
  o.buildings.reduce((floor, f) => (f.top > floor && f.top <= feet + STEP_M && covers(f, p) ? f.top : floor), ground);

/** Moves a body of radius `r` out of every wall and trunk it overlaps. Worked out in metres around `p`. */
function pushOut(p: LngLat, o: Obstacles, r: number): LngLat {
  const kx = mPerDegLng(p.lat);
  let x = 0;
  let y = 0;
  const away = (qx: number, qy: number, min: number) => {
    const d = Math.hypot(x - qx, y - qy);
    if (d >= min || d < 1e-9) return;
    x = qx + ((x - qx) / d) * min;
    y = qy + ((y - qy) / d) * min;
  };
  const padX = r / kx;
  const padY = r / M_PER_DEG_LAT;
  const near = o.buildings.filter((f) => p.lng >= f.minX - 2 * padX && p.lng <= f.maxX + 2 * padX && p.lat >= f.minY - 2 * padY && p.lat <= f.maxY + 2 * padY);
  // a corner is two walls: a second and third pass settle what the first one pushed into the neighbour
  for (let pass = 0; pass < 3; pass++) {
    for (const f of near) {
      for (const ring of f.rings) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const ax = (ring[j]![0]! - p.lng) * kx, ay = (ring[j]![1]! - p.lat) * M_PER_DEG_LAT;
          const dx = (ring[i]![0]! - p.lng) * kx - ax, dy = (ring[i]![1]! - p.lat) * M_PER_DEG_LAT - ay;
          const len2 = dx * dx + dy * dy;
          const t = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
          away(ax + t * dx, ay + t * dy, r);
        }
      }
    }
    for (const t of o.trees) away((t.lng - p.lng) * kx, (t.lat - p.lat) * M_PER_DEG_LAT, t.r + r);
  }
  return offsetBy(p, x, y);
}

/**
 * Where a body of radius `r` ends up on the way from `from` to `to`: walls and trunks push it aside, so it slides along them.
 * Walked in short pieces, so that no wall is jumped over. Whoever is inside a building already is never held.
 */
export function walkTo(from: LngLat, to: LngLat, o: Obstacles, r: number): LngLat {
  if (insideBuilding(from, o)) return to;
  const steps = Math.max(1, Math.ceil(distanceM(from, to) / (r / 2)));
  const dLng = (to.lng - from.lng) / steps;
  const dLat = (to.lat - from.lat) / steps;
  let p = from;
  for (let i = 0; i < steps; i++) {
    const next = pushOut({ lng: p.lng + dLng, lat: p.lat + dLat }, o, r);
    if (insideBuilding(next, o)) break;
    p = next;
  }
  return p;
}

/** The nearest spot outside every building (searched in rings), for a walk that starts on a roof. */
export function freeSpot(p: LngLat, o: Obstacles, r: number, maxM = 80): LngLat {
  if (!insideBuilding(p, o)) return p;
  for (let d = 2; d <= maxM; d += 2) {
    for (let a = 0; a < 16; a++) {
      const q = offsetBy(p, d * Math.sin((a * Math.PI) / 8), d * Math.cos((a * Math.PI) / 8));
      if (insideBuilding(q, o)) continue;
      const clear = pushOut(q, o, r);
      if (!insideBuilding(clear, o)) return clear;
    }
  }
  return p;
}

/** Trunk radius of a tree from its height (m), 9 m where none is mapped, as the Bäume layer does. */
export const trunkRadius = (height: number | undefined) => Math.max(0.15, Math.min(0.5, (height && height > 0 ? height : 9) * 0.03));
