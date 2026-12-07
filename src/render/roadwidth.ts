// How wide a street is by what OpenStreetMap says of it (the `roads` tiles of orbis-data), and which of those lines belongs to which line of
// the base tiles. Pure, local metres; used by `roadnet.ts` in the worker.
import type { XY } from './roadgeom';

export type Parking = 'lane' | 'diagonal' | 'perpendicular' | 'half' | 'no';

/** one street of the `roads` tiles */
export interface RoadHint {
  line: [number, number][];
  highway: string;
  layer?: number;
  width?: number;
  lanes?: number;
  /** `lanes:forward`, `lanes:backward` (along and against the way) */
  lanesF?: number;
  lanesB?: number;
  /** `width:lanes`, as tagged ("3|3.5") */
  widthLanes?: string;
  parkL?: Parking;
  parkR?: Parking;
  cycleL?: 'lane' | 'no';
  cycleR?: 'lane' | 'no';
  /** `lane_markings=no` */
  unmarked?: boolean;
}

/**
 * What a hint says of a line: its width (m), and how many lanes where that is said (0: none are painted). `split`: the lanes along and
 * against the line, where they are known; `band`: the width the lanes take (the rest is parking and cycle lanes), `shift` how far its middle
 * lies left of the line's (m, negative: right).
 */
export interface Measured { w?: number; lanes?: number; split?: [number, number]; band?: number; shift?: number }

/** room taken on the carriageway beside the lanes (m) */
const PARKING_M: Record<Parking, number> = { lane: 2.2, half: 1.1, diagonal: 4.5, perpendicular: 5, no: 0 };
const CYCLE_LANE_M = 1.6;
const laneM = (cls: string) => (cls === 'motorway' || cls === 'trunk' ? 3.5 : cls === 'primary' ? 3.25 : 3);
/** a main road is never drawn narrower than a lane with its margins, whatever a single value says */
const MAIN = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);
const clampW = (w: number, cls: string) => Math.round(Math.max(MAIN.has(cls) ? 4 : 2.5, Math.min(35, w)) * 10) / 10;

/**
 * Kerb to kerb: the sum of `width:lanes`, else `width`, else the lanes with the parking and cycle lanes beside them. Where nothing is said of
 * parking, the lanes alone may well be narrower than the street: then at least `usual` (the width the class gets without any of this).
 */
export function measure(h: RoadHint, cls: string, usual: number): Measured {
  const lanes = h.unmarked ? 0 : h.lanes;
  const out: Measured = lanes === undefined ? {} : { lanes };
  const park = (h.parkL ? PARKING_M[h.parkL] : 0) + (h.parkR ? PARKING_M[h.parkR] : 0);
  const cycle = (h.cycleL === 'lane' ? CYCLE_LANE_M : 0) + (h.cycleR === 'lane' ? CYCLE_LANE_M : 0);
  // the lanes' band is known only where it is said what lies beside them
  const sides = !!(h.parkL || h.parkR || h.cycleL || h.cycleR);
  const parts = h.widthLanes?.split('|').map((v) => Number(v.trim().replace(',', '.')));
  if (parts?.every((v) => v > 0)) {
    const band = parts.reduce((a, b) => a + b, 0);
    return { ...out, w: clampW(band + park, cls), band };
  }
  if (h.width) {
    const w = clampW(h.width, cls);
    return { ...out, w, ...(sides && lanes && w - park - cycle >= lanes * MIN_LANE_M ? { band: w - park - cycle } : {}) };
  }
  if (!h.lanes) return out;
  const band = h.lanes * laneM(cls);
  const w = band + park + cycle;
  return { ...out, w: clampW(h.parkL || h.parkR ? w : Math.max(w, usual), cls), ...(sides ? { band } : {}) };
}

/** a lane is at least this wide (m): narrower, the lanes are not drawn apart */
export const MIN_LANE_M = 2.3;

/** room taken on the left and on the right of a way, in its own direction (m) */
const roomOn = (h: RoadHint): [number, number] => [
  (h.parkL ? PARKING_M[h.parkL] : 0) + (h.cycleL === 'lane' ? CYCLE_LANE_M : 0),
  (h.parkR ? PARKING_M[h.parkR] : 0) + (h.cycleR === 'lane' ? CYCLE_LANE_M : 0),
];

/** the drawing class (`roadnet.ts`) of a `highway` value */
export const classOfHighway = (h: string): string =>
  h.endsWith('_link') ? 'link' : h === 'unclassified' || h === 'residential' || h === 'living_street' || h === 'road' || h === 'busway' ? 'minor' : h;

/** the base tiles' line and the mapped way lie this close (m): the tiles' grid, their simplification, our smoothing */
const MATCH_M = 4;
const PARALLEL = Math.cos((20 * Math.PI) / 180);
const STEP_M = 8;
const CELL = 24;

type Seg = { a: XY; b: XY; cls: string; hint: RoadHint };

/**
 * Finds the hint of a line: along it, the mapped way of the same class beside it. Where at least half of the line has one, the widths and lane
 * counts met most (median) are its; a mapped way on another level never counts.
 */
export function hintMatcher(hints: readonly RoadHint[], to: (p: readonly number[]) => XY): (pts: readonly XY[], cls: string, usual: number) => Measured {
  const cells = new Map<string, Seg[]>();
  for (const hint of hints) {
    if (hint.layer) continue;
    const cls = classOfHighway(hint.highway);
    const pts = hint.line.map(to);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!, b = pts[i]!;
      for (let x = Math.floor(Math.min(a[0], b[0]) / CELL); x <= Math.floor(Math.max(a[0], b[0]) / CELL); x++) {
        for (let y = Math.floor(Math.min(a[1], b[1]) / CELL); y <= Math.floor(Math.max(a[1], b[1]) / CELL); y++) {
          const k = `${x},${y}`, list = cells.get(k);
          if (list) list.push({ a, b, cls, hint }); else cells.set(k, [{ a, b, cls, hint }]);
        }
      }
    }
  }
  const beside = (p: XY, t: XY, cls: string): { hint: RoadHint; along: boolean } | undefined => {
    let best: { hint: RoadHint; along: boolean } | undefined, bd = MATCH_M;
    const cx = Math.floor(p[0] / CELL), cy = Math.floor(p[1] / CELL);
    for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (const s of cells.get(`${x},${y}`) ?? []) {
      // a ramp of a motorway or main road is `link` in both, a slip road the tiles do not mark as one keeps its class
      if (s.cls !== cls) continue;
      const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1], l2 = dx * dx + dy * dy;
      const dot = dx * t[0] + dy * t[1];
      if (!l2 || Math.abs(dot) < PARALLEL * Math.sqrt(l2)) continue;
      const u = Math.max(0, Math.min(1, ((p[0] - s.a[0]) * dx + (p[1] - s.a[1]) * dy) / l2));
      const d = Math.hypot(p[0] - s.a[0] - dx * u, p[1] - s.a[1] - dy * u);
      if (d < bd) { bd = d; best = { hint: s.hint, along: dot > 0 }; }
    }
    return best;
  };
  const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
  return (pts, cls, usual) => {
    let samples = 0, met = 0;
    const widths: number[] = [], lanes: number[] = [], bands: number[] = [], shifts: number[] = [], splits = new Map<string, number>();
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!, b = pts[i]!, len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!len) continue;
      const t: XY = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
      const n = Math.ceil(len / STEP_M);
      for (let k = 0; k < n; k++) {
        const s = ((k + 0.5) * len) / n;
        const found = beside([a[0] + t[0] * s, a[1] + t[1] * s], t, cls);
        samples++;
        if (!found) continue;
        met++;
        const { hint: h, along } = found;
        const m = measure(h, cls, usual);
        if (m.w !== undefined) widths.push(m.w);
        if (m.lanes !== undefined) lanes.push(m.lanes);
        if (m.band !== undefined) {
          const [l, r] = along ? roomOn(h) : roomOn(h).reverse();
          bands.push(m.band);
          shifts.push((r! - l!) / 2);
        }
        // the way may run against the line: its forward lanes are then the line's backward ones
        if (h.lanesF !== undefined && h.lanesB !== undefined) {
          const k = along ? `${h.lanesF}|${h.lanesB}` : `${h.lanesB}|${h.lanesF}`;
          splits.set(k, (splits.get(k) ?? 0) + 1);
        }
      }
    }
    if (!samples || met * 2 < samples) return {};
    const out: Measured = {};
    // half of what was met must say it: one mapped block must not widen a whole street
    if (widths.length * 2 >= met) out.w = median(widths);
    if (lanes.length * 2 >= met) out.lanes = median(lanes);
    if (bands.length * 2 >= met) { out.band = median(bands); out.shift = median(shifts); }
    const [split, n] = [...splits].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
    if (n * 2 >= met) out.split = split.split('|').map(Number) as [number, number];
    return out;
  };
}

/** one line of paint along a street: `at` metres left of its middle (negative: right); `centre`: the line between the two directions */
export interface LaneLine { at: number; centre: boolean }

/**
 * Where the lines between the lanes lie, for a street `w` wide: on a oneway street between all of them, on a two-way street also the centre
 * line between the directions (traffic on the right: the lanes against the line lie on its left). Undefined where that is not known (an odd
 * count both ways without `lanes:forward`/`backward`), for a single lane, or where the lanes would come out narrower than MIN_LANE_M.
 */
export function laneLines(oneway: number, m: Measured, w: number): { lines: LaneLine[]; centres: number[] } | undefined {
  const n = m.lanes;
  if (!n || n < 2) return undefined;
  const band = Math.min(m.band ?? w, w);
  // the band stays on the carriageway, whatever the shift says
  const mid = Math.max(-(w - band) / 2, Math.min((w - band) / 2, m.band !== undefined ? (m.shift ?? 0) : 0));
  let back: number, total: number;
  if (oneway !== 0) { back = -1; total = n; } else {
    const split: [number, number] | undefined = m.split && m.split[0] + m.split[1] === n ? m.split : n % 2 === 0 ? [n / 2, n / 2] : undefined;
    if (!split) return undefined;
    [back, total] = [split[1], n];
  }
  const lane = band / total;
  if (lane < MIN_LANE_M) return undefined;
  const left = mid + band / 2;
  const lines: LaneLine[] = [];
  for (let k = 1; k < total; k++) lines.push({ at: left - k * lane, centre: k === back });
  return { lines, centres: Array.from({ length: total }, (_, k) => left - (k + 0.5) * lane) };
}
