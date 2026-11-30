// Navigation route: the OSRM answer (routing.openstreetmap.de, free, no key, the same server the route planner uses)
// turned into what a driving guide needs: maneuvers with arrow, banner text, road, lanes and where along the line they are.
import type { RouteMode } from '../routes/osrm';

export type Arrow =
  | 'depart' | 'straight' | 'slight-left' | 'left' | 'sharp-left' | 'slight-right' | 'right' | 'sharp-right' | 'uturn'
  | 'roundabout' | 'merge' | 'fork-left' | 'fork-right' | 'ramp-left' | 'ramp-right' | 'arrive' | 'arrive-left' | 'arrive-right';

export interface Lane { indications: string[]; valid: boolean }

export interface NavStep {
  arrow: Arrow;
  /** Banner headline: "Rechts abbiegen", "Ausfahrt 54C", "Kreisverkehr, 2. Ausfahrt". */
  title: string;
  /** Second banner line: the road after the maneuver, or the direction sign ("Richtung Hamburg") at ramps and forks. */
  road: string;
  /** Road number ("A 7") for the small sign next to the road, when there is one. */
  ref?: string;
  /** What the voice says after the distance: "links abbiegen auf Ballindamm". */
  spoken: string;
  /** Meters along the line where the maneuver happens. */
  start: number;
  /** Meters / seconds up to the next maneuver (steps without a maneuver of their own are added to the step before). */
  distance: number;
  duration: number;
  lng: number;
  lat: number;
  /** Lanes of the road before the maneuver, when the map knows them and they matter. */
  lanes?: Lane[];
  last: boolean;
}

export interface NavRoute {
  mode: RouteMode;
  distance: number;
  duration: number;
  coords: [number, number][];
  /** Meters along the line at each coordinate; the last one is the length of the line. */
  cum: number[];
  steps: NavStep[];
  /** Name of the main road, as the option card shows it ("über A 7"). */
  via: string;
}

interface OsrmIntersection { lanes?: { valid: boolean; indications: string[] }[] }
interface OsrmStep {
  distance: number; duration: number; name?: string; ref?: string; destinations?: string; exits?: string;
  maneuver: { type: string; modifier?: string; location: [number, number]; exit?: number };
  intersections?: OsrmIntersection[];
}
export interface OsrmNavJson {
  code?: string;
  routes?: { distance: number; duration: number; geometry: { coordinates: [number, number][] }; legs: { steps: OsrmStep[] }[] }[];
}

const rad = Math.PI / 180;
const M = 111_320;
/** Meters between two points (flat approximation, fine for the short hops of a polyline). */
export const meters = (a: readonly [number, number], b: readonly [number, number]) => Math.hypot((b[0] - a[0]) * Math.cos(((a[1] + b[1]) / 2) * rad), b[1] - a[1]) * M;

export function cumulative(coords: readonly [number, number][]): number[] {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1]! + meters(coords[i - 1]!, coords[i]!));
  return cum;
}

const SIDE_ARROW: Record<string, Arrow> = {
  left: 'left', right: 'right', 'slight left': 'slight-left', 'slight right': 'slight-right', 'sharp left': 'sharp-left', 'sharp right': 'sharp-right', straight: 'straight', uturn: 'uturn',
};
const SIDE_DE: Record<string, string> = { left: 'links', right: 'rechts', 'slight left': 'leicht links', 'slight right': 'leicht rechts', 'sharp left': 'scharf links', 'sharp right': 'scharf rechts' };
const isLeft = (m?: string) => !!m && m.includes('left');

/** A step the driver need not be told about: the road only changes its name or goes straight on. */
export function isQuiet(type: string, modifier?: string): boolean {
  if (type === 'notification' || type === 'new name') return true;
  if ((type === 'continue' || type === 'turn') && (!modifier || modifier === 'straight')) return true;
  return false;
}

interface Words { arrow: Arrow; title: string; verb: string }

/** Arrow, banner headline and spoken verb of one OSRM maneuver. */
export function words(s: OsrmStep, finalLeg: boolean): Words {
  const { type, modifier, exit } = s.maneuver;
  const side = modifier ? SIDE_DE[modifier] : undefined;
  const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
  switch (type) {
    case 'depart':
      return { arrow: 'depart', title: 'Starten', verb: 'losfahren' };
    case 'arrive': {
      if (!finalLeg) return { arrow: 'arrive', title: 'Zwischenziel', verb: 'Zwischenziel erreicht' };
      const a: Arrow = modifier === 'left' ? 'arrive-left' : modifier === 'right' ? 'arrive-right' : 'arrive';
      const where = a === 'arrive-left' ? ', links' : a === 'arrive-right' ? ', rechts' : '';
      return { arrow: a, title: `Ziel erreicht${where}`, verb: `Ziel erreicht${where}` };
    }
    case 'roundabout':
    case 'rotary':
    case 'roundabout turn':
    case 'exit roundabout':
    case 'exit rotary':
      return exit
        ? { arrow: 'roundabout', title: `Kreisverkehr, ${exit}. Ausfahrt`, verb: `im Kreisverkehr die ${exit}. Ausfahrt nehmen` }
        : { arrow: 'roundabout', title: 'Kreisverkehr', verb: 'in den Kreisverkehr einfahren' };
    case 'merge':
      return { arrow: 'merge', title: `Einfädeln${side ? ` ${side}` : ''}`, verb: `einfädeln${side ? ` ${side}` : ''}` };
    case 'on ramp':
      return { arrow: isLeft(modifier) ? 'ramp-left' : 'ramp-right', title: 'Auffahrt', verb: `die Auffahrt nehmen` };
    case 'off ramp': {
      const nr = s.exits ? ` ${s.exits}` : '';
      return { arrow: isLeft(modifier) ? 'ramp-left' : 'ramp-right', title: `Ausfahrt${nr}`, verb: `die Ausfahrt${nr} nehmen` };
    }
    case 'fork': {
      const l = isLeft(modifier);
      return { arrow: l ? 'fork-left' : 'fork-right', title: l ? 'Links halten' : 'Rechts halten', verb: l ? 'links halten' : 'rechts halten' };
    }
    default: {
      if (modifier === 'uturn') return { arrow: 'uturn', title: 'Wenden', verb: 'wenden' };
      const arrow = (modifier && SIDE_ARROW[modifier]) || 'straight';
      if (arrow === 'straight') return { arrow, title: 'Geradeaus', verb: 'geradeaus weiterfahren' };
      return { arrow, title: `${cap(side!)} abbiegen`, verb: `${side} abbiegen` };
    }
  }
}

/** Lanes only when the map knows them and they help: some, but not all, are valid. */
function laneInfo(s: OsrmStep): Lane[] | undefined {
  const lanes = s.intersections?.[0]?.lanes;
  if (!lanes || lanes.length < 2) return undefined;
  const ok = lanes.filter((l) => l.valid).length;
  return ok > 0 && ok < lanes.length ? lanes.map((l) => ({ indications: l.indications, valid: l.valid })) : undefined;
}

type OsrmRoute = NonNullable<OsrmNavJson['routes']>[number];

export function toNavRoute(r: OsrmRoute, mode: RouteMode): NavRoute {
  const coords = r.geometry.coordinates;
  const cum = cumulative(coords);
  // OSRM's step lengths and our polyline length differ by a hair: scale so that the last maneuver sits at the end of the line
  const scale = r.distance > 0 ? cum[cum.length - 1]! / r.distance : 1;
  const steps: NavStep[] = [];
  let at = 0;
  r.legs.forEach((leg, li) => {
    leg.steps.forEach((s, si) => {
      const start = at * scale;
      at += s.distance;
      const last = si === leg.steps.length - 1;
      const prev = steps[steps.length - 1];
      if (si > 0 && !last && isQuiet(s.maneuver.type, s.maneuver.modifier) && prev) {
        prev.distance += s.distance * scale;
        prev.duration += s.duration;
        return;
      }
      const w = words(s, li === r.legs.length - 1);
      const name = s.name || s.ref || '';
      const ramp = ['off ramp', 'on ramp', 'fork', 'merge'].includes(s.maneuver.type) && s.destinations;
      const dest = s.destinations?.split(',')[0]?.trim();
      const road = ramp && dest ? `Richtung ${dest}` : name;
      const lanes = laneInfo(s);
      steps.push({
        arrow: w.arrow,
        title: w.title,
        road,
        ...(s.ref ? { ref: s.ref.split(';')[0]!.trim() } : {}),
        spoken: w.arrow === 'arrive' || w.arrow.startsWith('arrive-') || w.arrow === 'depart' ? w.verb : `${w.verb}${road ? (ramp && dest ? ` Richtung ${dest}` : ` auf ${name}`) : ''}`,
        start,
        distance: s.distance * scale,
        duration: s.duration,
        lng: s.maneuver.location[0],
        lat: s.maneuver.location[1],
        ...(lanes ? { lanes } : {}),
        last: last && li === r.legs.length - 1,
      });
    });
  });
  // the main road: the longest step by name
  const byRoad = new Map<string, number>();
  for (const s of steps) if (s.road && !s.road.startsWith('Richtung')) byRoad.set(s.ref ?? s.road, (byRoad.get(s.ref ?? s.road) ?? 0) + s.distance);
  const via = [...byRoad.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  return { mode, distance: r.distance, duration: r.duration, coords, cum, steps, via };
}

/** The route and up to two alternatives, fastest first. Throws when the response holds none. */
export function parseNavRoutes(j: OsrmNavJson, mode: RouteMode): NavRoute[] {
  const rs = j.code === 'Ok' ? j.routes?.slice(0, 3) : undefined;
  if (!rs?.length) throw new Error(j.code === 'NoRoute' ? 'Keine Route gefunden' : 'Routenberechnung fehlgeschlagen');
  return rs.map((r) => toNavRoute(r, mode));
}

export async function fetchNavRoutes(mode: RouteMode, pts: readonly { lng: number; lat: number }[], signal: AbortSignal): Promise<NavRoute[]> {
  const path = pts.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  const alt = pts.length === 2 ? 3 : 'false';
  const res = await fetch(`https://routing.openstreetmap.de/routed-${mode}/route/v1/driving/${path}?overview=full&geometries=geojson&steps=true&alternatives=${alt}`, { signal });
  if (!res.ok && res.status !== 400 && res.status !== 404) throw new Error('Routenserver nicht erreichbar');
  return parseNavRoutes((await res.json()) as OsrmNavJson, mode);
}
