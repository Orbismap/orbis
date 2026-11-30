import type { JSX } from 'preact';
import type { Arrow, Lane } from './route';

/** Strokes of every arrow in a 48 × 48 box, drawn from the bottom up; left turns are the right ones mirrored. */
const SHAPES: Record<string, string> = {
  straight: 'M24 42V10M14 20 24 10 34 20',
  right: 'M14 42V27a9 9 0 0 1 9-9h13M29 11l7 7-7 7',
  'slight-right': 'M16 42V32l14-14M21 17h10v10',
  'sharp-right': 'M13 10v12a6 6 0 0 0 6 6h14M26 21l7 7-7 7',
  uturn: 'M14 42V21a10 10 0 0 1 20 0v9M27 24l7 7 7-7',
  roundabout: 'M24 46v-9M15 28a9 9 0 1 0 18 0 9 9 0 0 0-18 0M24 19V6M17 13l7-7 7 7',
  merge: 'M12 42V34L24 20V8M36 42V34L24 20M17 14l7-7 7 7',
  'fork-right': 'M18 42V10M18 28l14-14M23 14h9v9',
  'ramp-right': 'M16 42V30l14-14M21 15h10v10',
  arrive: 'M24 6a10 10 0 0 1 10 10c0 8-10 24-10 24S14 24 14 16A10 10 0 0 1 24 6zM24 12.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z',
};
const MIRRORED = new Set(['left', 'slight-left', 'sharp-left', 'fork-left', 'ramp-left', 'arrive-left']);
const BASE: Record<string, string> = {
  left: 'right', 'slight-left': 'slight-right', 'sharp-left': 'sharp-right', 'fork-left': 'fork-right', 'ramp-left': 'ramp-right',
  'arrive-left': 'arrive', 'arrive-right': 'arrive', depart: 'straight',
};

function parts(arrow: string): { d: string; mirror: boolean } {
  const base = BASE[arrow] ?? arrow;
  return { d: SHAPES[base] ?? SHAPES.straight!, mirror: MIRRORED.has(arrow) };
}

/** The arrow of a maneuver, white, for the banner and the "Dann" pill. */
export function ManeuverIcon({ arrow, size = 52 }: { arrow: Arrow; size?: number }): JSX.Element {
  const { d, mirror } = parts(arrow);
  const pin = arrow.startsWith('arrive');
  return (
    <svg class="nv-arrow" viewBox="0 0 48 48" width={size} height={size} aria-hidden="true" fill={pin ? 'currentColor' : 'none'} stroke="currentColor" stroke-width={pin ? 0 : 5} stroke-linecap="round" stroke-linejoin="round" fill-rule="evenodd">
      <path d={d} {...(mirror ? { transform: 'matrix(-1 0 0 1 48 0)' } : {})} />
    </svg>
  );
}

const LANE: Record<string, string> = {
  left: 'left', 'slight left': 'slight-left', 'sharp left': 'sharp-left', straight: 'straight', right: 'right', 'slight right': 'slight-right', 'sharp right': 'sharp-right', uturn: 'uturn', none: 'straight',
};

/** One lane of the lane guidance: its arrows, bold and white when the lane leads to the maneuver, faint when it does not. */
export function LaneArrow({ lane }: { lane: Lane }): JSX.Element {
  return (
    <svg class="nv-lane" data-valid={lane.valid} viewBox="0 0 48 48" width="26" height="26" aria-hidden="true" fill="none" stroke="currentColor" stroke-width={lane.valid ? 5.5 : 4.5} stroke-linecap="round" stroke-linejoin="round">
      {lane.indications.map((ind, i) => {
        const a = LANE[ind] ?? 'straight';
        const { d, mirror } = parts(a);
        return <path key={i} d={d} {...(mirror ? { transform: 'matrix(-1 0 0 1 48 0)' } : {})} />;
      })}
    </svg>
  );
}
