// Pure guidance math: where on the route a position is, what comes next, how far and how long it is to go,
// where the camera should look. No state and no DOM here (state/navigation.ts drives it).
import { formatNumber, NNBSP } from '../../core/format';
import { meters, type NavRoute, type NavStep } from './route';

const rad = Math.PI / 180;
const M = 111_320;

export interface Snap {
  /** Meters along the line of the nearest point. */
  along: number;
  /** Meters between the position and that point. */
  dist: number;
  /** The nearest point on the line. */
  point: [number, number];
}

/**
 * The nearest point of the route to `p`. With `hint` (the last distance along) only the stretch from a little behind to a
 * good way ahead is searched first, so a route that crosses itself does not make the position jump to the other pass; when
 * nothing there is close, the whole line is searched (a shortcut, or a restart).
 */
export function snap(route: Pick<NavRoute, 'coords' | 'cum'>, p: readonly [number, number], hint?: number): Snap {
  const { coords, cum } = route;
  const k = Math.cos(p[1] * rad);
  const search = (from: number, to: number): Snap | undefined => {
    let best: Snap | undefined;
    for (let i = Math.max(1, from); i < Math.min(coords.length, to + 1); i++) {
      const a = coords[i - 1]!, b = coords[i]!;
      const ax = (a[0] - p[0]) * k * M, ay = (a[1] - p[1]) * M;
      const dx = (b[0] - a[0]) * k * M, dy = (b[1] - a[1]) * M;
      const len2 = dx * dx + dy * dy;
      const t = len2 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2)) : 0;
      const d = Math.hypot(ax + t * dx, ay + t * dy);
      if (!best || d < best.dist) best = { dist: d, along: cum[i - 1]! + (cum[i]! - cum[i - 1]!) * t, point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] };
    }
    return best;
  };
  if (hint !== undefined) {
    const lo = lowerBound(cum, hint - 150);
    const hi = lowerBound(cum, hint + 2000);
    const near = search(lo, hi);
    if (near && near.dist < 60) return near;
  }
  return search(1, coords.length) ?? { along: 0, dist: Infinity, point: [coords[0]![0], coords[0]![1]] };
}

/** First index whose value is >= x. */
function lowerBound(a: readonly number[], x: number): number {
  let lo = 0, hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The point at `along` meters. */
export function pointAt(route: Pick<NavRoute, 'coords' | 'cum'>, along: number): [number, number] {
  const { coords, cum } = route;
  if (along <= 0) return [coords[0]![0], coords[0]![1]];
  const end = cum[cum.length - 1]!;
  if (along >= end) return [coords[coords.length - 1]![0], coords[coords.length - 1]![1]];
  const i = lowerBound(cum, along);
  const a = coords[i - 1]!, b = coords[i]!;
  const span = cum[i]! - cum[i - 1]!;
  const t = span ? (along - cum[i - 1]!) / span : 0;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Compass bearing in degrees from a to b. */
export function bearing(a: readonly [number, number], b: readonly [number, number]): number {
  const y = Math.sin((b[0] - a[0]) * rad) * Math.cos(b[1] * rad);
  const x = Math.cos(a[1] * rad) * Math.sin(b[1] * rad) - Math.sin(a[1] * rad) * Math.cos(b[1] * rad) * Math.cos((b[0] - a[0]) * rad);
  return ((Math.atan2(y, x) / rad) + 360) % 360;
}

/** Direction of the road at `along`, looked at over a stretch of `span` meters ahead (a single short segment would jitter). */
export function headingAt(route: Pick<NavRoute, 'coords' | 'cum'>, along: number, span = 25): number {
  const end = route.cum[route.cum.length - 1]!;
  const a = Math.max(0, Math.min(along, end - span));
  return bearing(pointAt(route, a), pointAt(route, Math.min(end, a + span)));
}

/** The route from `along` on: for drawing only what is still ahead. */
export function remainingLine(route: Pick<NavRoute, 'coords' | 'cum'>, along: number): [number, number][] {
  const from = lowerBound(route.cum, along);
  return [pointAt(route, along), ...route.coords.slice(from)];
}

export interface Progress {
  /** Index of the next maneuver in `route.steps`. */
  next: number;
  step: NavStep;
  /** Meters to it. */
  toStep: number;
  /** The maneuver after it, when it follows closely enough to warn about ("Dann"). */
  then?: NavStep;
  /** Meters left, and seconds. */
  remaining: number;
  remainingTime: number;
}

/** Maneuvers closer together than this are announced as a pair. */
export const THEN_WITHIN = 250;

export function progressAt(route: NavRoute, along: number): Progress {
  const { steps } = route;
  let next = steps.length - 1;
  for (let i = 1; i < steps.length; i++) {
    if (steps[i]!.start > along) {
      next = i;
      break;
    }
  }
  const step = steps[next]!;
  const cur = steps[Math.max(0, next - 1)]!;
  const total = route.cum[route.cum.length - 1]!;
  const left = Math.max(0, total - along);
  // time: what is left of the current stretch plus every stretch after it, scaled to the distance still to go
  const frac = cur.distance > 0 ? Math.min(1, Math.max(0, (along - cur.start) / cur.distance)) : 1;
  let time = next === 0 ? 0 : cur.duration * (1 - frac);
  for (let i = next; i < steps.length; i++) time += steps[i]!.duration;
  const after = steps[next + 1];
  return {
    next,
    step,
    toStep: Math.max(0, step.start - along),
    ...(after && !step.last && after.start - step.start < THEN_WITHIN ? { then: after } : {}),
    remaining: left,
    remainingTime: time,
  };
}

/** "300" and "m", "1,5" and "km": the distance of the banner in two parts, so the number can be big and the unit small. */
export function distanceParts(m: number): { value: string; unit: string } {
  if (m < 1000) {
    const step = m < 100 ? 10 : 50;
    return { value: String(Math.max(0, Math.round(m / step) * step)), unit: 'm' };
  }
  return { value: formatNumber(m / 1000, m < 10_000 ? 1 : 0), unit: 'km' };
}

export const distanceText = (m: number) => {
  const p = distanceParts(m);
  return `${p.value}${NNBSP}${p.unit}`;
};

/** "7 Min." / "1 Std. 5 Min.": the time left, in the parts the ETA bar sets big and small. */
export function durationParts(s: number): { value: string; unit: string }[] {
  const min = Math.max(1, Math.round(s / 60));
  if (min < 60) return [{ value: String(min), unit: 'Min.' }];
  const h = Math.floor(min / 60), m = min % 60;
  return m ? [{ value: String(h), unit: 'Std.' }, { value: String(m), unit: 'Min.' }] : [{ value: String(h), unit: 'Std.' }];
}

/** The camera while driving: tilted, behind the vehicle, zoom by speed, pulled back ahead of a hard maneuver and close for it. */
export interface CameraPlan { zoom: number; pitch: number }
export function cameraPlan(speed: number, toStep: number, hasLanes: boolean, mode: NavRoute['mode'] = 'car'): CameraPlan {
  if (mode !== 'car') return { zoom: mode === 'bike' ? 17.6 : 18, pitch: 55 };
  const kmh = speed * 3.6;
  let zoom = 17.3 - Math.min(1.6, Math.max(0, (kmh - 30) / 60) * 1.6);
  // smart zoom: a broader view of the junction while the lanes matter, then in for the turn
  if (hasLanes && toStep > 150 && toStep < 700) zoom -= 0.6;
  else if (toStep <= 150) zoom += 0.5;
  return { zoom: Math.round(zoom * 100) / 100, pitch: kmh > 70 ? 55 : 60 };
}

/** Meters between two points; re-exported so the state module needs no second import. */
export const between = meters;
