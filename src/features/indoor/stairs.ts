// Flights of steps as stacked extrusions: one polygon per tread following the way, with a flat landing at sharp bends. Heights are metres
// above the foot of the flight. Pure, local metres.
import type { XY } from '../../render/roadgeom';
import { ESCALATOR_WIDTH_M, LEVEL_M, RISER_M, STAIR_WIDTH_M, STEP_SLAB_M } from './measures';
import { onShownLevel, parseLevels } from './levels';

export interface Flight {
  /** the way, oriented uphill */
  line: XY[];
  lo: number;
  hi: number;
  width: number;
  steps: number;
  rise: number;
  escalator: boolean;
  handrail: boolean;
}

type Tags = Readonly<Record<string, unknown>>;

/** a riser outside of this is a wrong `step_count` (or one that counts only a part of the way) */
const RISER_RANGE: readonly [number, number] = [0.1, 0.26];
const MAX_STEPS = 400;
/** a bend sharper than this gets a flat landing */
const LANDING_BEND = (30 * Math.PI) / 180;
/** the bisector of a sharper bend is not followed further: the miter would run away */
const MAX_BEND = (120 * Math.PI) / 180;

export const isEscalator = (tags: Tags) => typeof tags.conveying === 'string' && tags.conveying !== 'no';

export function stairWidth(tags: Tags): number {
  const w = Number.parseFloat(String(tags.width ?? ''));
  return w >= 0.5 && w <= 30 ? w : isEscalator(tags) ? ESCALATOR_WIDTH_M : STAIR_WIDTH_M;
}

export function stepCount(rise: number, tagged: unknown): number {
  const n = Number(tagged);
  if (Number.isInteger(n) && n > 0 && rise / n >= RISER_RANGE[0] && rise / n <= RISER_RANGE[1]) return Math.min(n, MAX_STEPS);
  return Math.max(1, Math.min(MAX_STEPS, Math.round(rise / RISER_M)));
}

/** points closer than 1 cm are one: a segment without a length has no direction */
function clean(line: readonly XY[]): XY[] {
  const out: XY[] = [];
  for (const p of line) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.01) out.push(p);
  }
  return out;
}

/** The flight of a `highway=steps` way, or null where its tags give no slope: it needs two levels and `incline` up or down. */
export function parseFlight(tags: Tags, way: readonly XY[]): Flight | null {
  const levels = parseLevels(tags.level);
  const incline = tags.incline;
  const line = clean(way);
  if (levels.length < 2 || (incline !== 'up' && incline !== 'down') || line.length < 2) return null;
  const lo = levels[0]!, hi = levels[levels.length - 1]!;
  const rise = (hi - lo) * LEVEL_M;
  const escalator = isEscalator(tags);
  return {
    line: incline === 'up' ? line : [...line].reverse(),
    lo, hi, rise, escalator,
    width: stairWidth(tags),
    steps: stepCount(rise, tags.step_count),
    handrail: tags.handrail !== 'no',
  };
}

/**
 * How a flight appears while level `shown` is on the ground: `up` in 3D when its foot is on that level (or a half level above it), `down` flat
 * when it reaches the level from below (an extrusion cannot go under the ground), null when it does not touch it.
 */
export function flightView(flight: Pick<Flight, 'lo' | 'hi'>, shown: number): 'up' | 'down' | null {
  if (onShownLevel(flight.lo, shown)) return 'up';
  return flight.lo < shown && flight.hi > shown - 1 + 1e-9 ? 'down' : null;
}

/** A polyline with cross sections that stay continuous round its bends: near a vertex the normal turns smoothly into the miter. */
export function path(line: readonly XY[], width: number) {
  const pts = clean(line);
  const at: number[] = [0], normals: XY[] = [];
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i]![0] - pts[i - 1]![0], dy = pts[i]![1] - pts[i - 1]![1], l = Math.hypot(dx, dy);
    at.push(at[i - 1]! + l);
    normals.push([-dy / l, dx / l]);
  }
  const length = at[at.length - 1]!;
  const half = width / 2;
  /** the inner vertices that turn: where, how much, the miter normal and how far its influence reaches */
  const bends = pts.slice(1, -1).map((_, k) => {
    const a = normals[k]!, b = normals[k + 1]!;
    const angle = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1])));
    const sx = a[0] + b[0], sy = a[1] + b[1], l = Math.hypot(sx, sy);
    const used = Math.min(angle, MAX_BEND), scale = 1 / Math.cos(used / 2);
    const miter: XY = l > 1e-6 ? [(sx / l) * scale, (sy / l) * scale] : a;
    return { s: at[k + 1]!, angle, miter, reach: 1.5 * half * Math.tan(used / 2) + 0.05 };
  });
  const segment = (s: number) => {
    let i = 0;
    while (i < normals.length - 1 && s > at[i + 1]!) i++;
    return i;
  };
  /** the point at `s` metres along the line, `offset` metres to its left */
  const point = (s: number, offset: number): XY => {
    const i = segment(s), t = (s - at[i]!) / (at[i + 1]! - at[i]!);
    let n = normals[i]!, weight = 0;
    for (const b of bends) {
      const w = 1 - Math.abs(s - b.s) / b.reach;
      if (w > weight) {
        weight = w;
        const own = normals[i]!;
        n = [own[0] + (b.miter[0] - own[0]) * w, own[1] + (b.miter[1] - own[1]) * w];
      }
    }
    const p = pts[i]!, q = pts[i + 1]!;
    return [p[0] + (q[0] - p[0]) * t + n[0] * offset, p[1] + (q[1] - p[1]) * t + n[1] * offset];
  };
  /** `s` values from a to b: both ends and every vertex in between */
  const samples = (a: number, b: number) => [a, ...at.filter((s) => s > a + 0.02 && s < b - 0.02), b];
  /** the closed ring of the stretch a..b between the offsets `d1` and `d2` */
  const strip = (a: number, b: number, d1: number, d2: number): XY[] => {
    const s = samples(a, b);
    const ring = [...s.map((v) => point(v, d1)), ...s.reverse().map((v) => point(v, d2))];
    ring.push(ring[0]!);
    return ring;
  };
  return { length, bends, point, samples, strip };
}

export interface Tread {
  /** the stretch of the way, metres from the foot */
  from: number;
  to: number;
  /** upper face and underside, metres above the foot */
  top: number;
  base: number;
  landing: boolean;
}
export interface FlightShape {
  treads: Tread[];
  /** the nosing line: height above the foot by distance along the way (flat across the landings) */
  profile: [s: number, z: number][];
}

/** flat stretches at the sharp bends, merged where they overlap; none where they would eat most of the flight */
function landingZones(p: ReturnType<typeof path>, width: number): [number, number][] {
  const zones: [number, number][] = [];
  for (const b of p.bends) {
    if (b.angle <= LANDING_BEND) continue;
    const reach = Math.max(b.reach, width / 2);
    const from = Math.max(0, b.s - reach), to = Math.min(p.length, b.s + reach);
    const last = zones[zones.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else zones.push([from, to]);
  }
  return zones.reduce((n, [a, b]) => n + b - a, 0) > p.length * 0.6 ? [] : zones;
}

export function flightShape(f: Pick<Flight, 'line' | 'width' | 'steps' | 'rise'>): FlightShape {
  const p = path(f.line, f.width);
  const zones = landingZones(p, f.width);
  const runs: [number, number][] = [];
  let from = 0;
  for (const [a, b] of [...zones, [p.length, p.length] as const]) {
    runs.push([from, a]);
    from = b;
  }
  const usable = runs.reduce((n, [a, b]) => n + b - a, 0);
  const riser = f.rise / f.steps;
  const treads: Tread[] = [], profile: [number, number][] = [[0, 0]];
  const add = (a: number, b: number, count: number, landing: boolean) => {
    const top = count * riser;
    treads.push({ from: a, to: b, top, base: Math.max(0, top - STEP_SLAB_M), landing });
  };
  let done = 0, walked = 0;
  runs.forEach(([a, b], k) => {
    walked += b - a;
    // cumulative rounding: the counts of the stretches add up to the flight's
    const until = k === runs.length - 1 ? f.steps : Math.round((f.steps * walked) / usable);
    const n = until - done;
    for (let i = 0; i < n; i++) {
      add(a + ((b - a) * i) / n, a + ((b - a) * (i + 1)) / n, done + i + 1, false);
      profile.push([a + ((b - a) * (i + 1)) / n, (done + i + 1) * riser]);
    }
    // a stretch too short for a step of its own is closed at the height reached
    if (!n && b - a > 0.02) add(a, b, Math.max(done, 0.3), true);
    done = until;
    const zone = zones[k];
    if (zone) {
      add(zone[0], zone[1], Math.max(done, 0.3), true);
      profile.push([zone[0], done * riser], [zone[1], done * riser]);
    }
  });
  if (profile[profile.length - 1]![0] < p.length - 0.02) profile.push([p.length, f.rise]);
  return { treads, profile };
}

/** The height of a profile at `s`, linear between its points. */
export function heightAlong(profile: readonly (readonly [number, number])[], s: number): number {
  let i = 1;
  while (i < profile.length - 1 && s > profile[i]![0]) i++;
  const [a, za] = profile[i - 1]!, [b, zb] = profile[i]!;
  return b > a ? za + (zb - za) * Math.max(0, Math.min(1, (s - a) / (b - a))) : zb;
}
