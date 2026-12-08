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
  /** `oneway`: 1 along the way, -1 against it */
  oneway?: 1 | -1;
  /** `turn:lanes`, `turn:lanes:forward`, `turn:lanes:backward`, as tagged ("left|through;right") */
  turn?: string;
  turnF?: string;
  turnB?: string;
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
export interface Measured {
  w?: number; lanes?: number; split?: [number, number]; band?: number; shift?: number;
  /** along the line (arc length `s`, m), what the way beside it says the lanes do: `fwd` for traffic along the line, `back` against it (`turn:lanes` as tagged) */
  turns?: TurnSample[];
  /** along the line (arc length `s`, m), the width the way beside it says: where it changes, one way ends and the next begins */
  widths?: { s: number; w: number }[];
}

/**
 * The arrow of a lane from its `turn:lanes` value: 'l', 's', 'r' and their combinations as the icons are named (`render/roadicons.ts`);
 * '' where none is painted (none, merging, turning back).
 */
export function arrowKind(v: string): string {
  const parts = v.split(';').map((x) => x.trim());
  const has = (d: string) => parts.some((x) => x === d || x === `slight_${d}` || x === `sharp_${d}`);
  return `${has('left') ? 'l' : ''}${parts.includes('through') ? 's' : ''}${has('right') ? 'r' : ''}`;
}

/** the `turn:lanes` of a way for traffic along it (forward) or against it */
const turnsOf = (h: RoadHint, forward: boolean): string | undefined =>
  forward ? h.turnF ?? (h.oneway === 1 ? h.turn : undefined) : h.turnB ?? (h.oneway === -1 ? h.turn : undefined);

export interface TurnSample { s: number; fwd?: string; back?: string }

/** the arrows are read from the way along this stretch before the junction they lead to (m) */
export const TURN_REACH_M = 30;

/**
 * The arrows of the lanes leading to a junction (`arrowKind`), from the left lane to the right as the driver sees them: what the ways say most along
 * the TURN_REACH_M before it, and up to its middle (a way with turning lanes is often short and ends in the middle of the junction). `zone`: the
 * junction along the line; `fwd`: coming from the line's start, else from its end.
 */
export function turnsBefore(samples: readonly TurnSample[] | undefined, zone: readonly [number, number], fwd: boolean): string[] | undefined {
  const votes = new Map<string, number>();
  const mid = (zone[0] + zone[1]) / 2;
  for (const t of samples ?? []) {
    const v = fwd ? t.fwd : t.back;
    if (v && (fwd ? t.s <= mid && t.s > zone[0] - TURN_REACH_M : t.s >= mid && t.s < zone[1] + TURN_REACH_M)) votes.set(v, (votes.get(v) ?? 0) + 1);
  }
  return [...votes].sort((a, b) => b[1] - a[1])[0]?.[0].split('|').map(arrowKind);
}

/** room taken on the carriageway beside the lanes (m) */
const PARKING_M: Record<Parking, number> = { lane: 2.2, half: 1.1, diagonal: 4.5, perpendicular: 5, no: 0 };
const CYCLE_LANE_M = 1.6;
/** beside the outer lane, to the kerb (m): gutter and edge strip */
const EDGE_M = 0.5;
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
  // the gutter and the edge strip on both sides: a carriageway is never just its lanes
  const w = band + park + cycle + 2 * EDGE_M;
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
 * counts met most (median) are its. `raised`: the line is a bridge, and the ways above ground count instead of those on it.
 */
export function hintMatcher(hints: readonly RoadHint[], to: (p: readonly number[]) => XY, raised = false): (pts: readonly XY[], cls: string, usual: number) => Measured {
  const cells = new Map<string, Seg[]>();
  for (const hint of hints) {
    // on the ground the ways without a layer; on a bridge those above ground (a bridge way without its layer tagged counts too: it is the way along it)
    if (raised ? (hint.layer ?? 0) < 0 : hint.layer) continue;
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
    const turns: TurnSample[] = [], said: { s: number; w: number }[] = [];
    let done = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!, b = pts[i]!, len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!len) continue;
      const t: XY = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
      const n = Math.ceil(len / STEP_M);
      const at = done;
      done += len;
      for (let k = 0; k < n; k++) {
        const s = ((k + 0.5) * len) / n;
        const found = beside([a[0] + t[0] * s, a[1] + t[1] * s], t, cls);
        samples++;
        if (!found) continue;
        met++;
        const { hint: h, along } = found;
        // going to the line's end is going along the way where the way runs along the line
        // going along the line is going along the way where the way runs along it
        const fwd = turnsOf(h, along), back = turnsOf(h, !along);
        if (fwd || back) turns.push({ s: at + s, ...(fwd ? { fwd } : {}), ...(back ? { back } : {}) });
        const m = measure(h, cls, usual);
        if (m.w !== undefined) { widths.push(m.w); said.push({ s: at + s, w: m.w }); }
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
    // the turning lanes are a short stretch before a junction: they count wherever they are, the rest only where it covers half the line
    const seen = { ...(turns.length ? { turns } : {}), ...(said.length ? { widths: said } : {}) };
    if (!samples || met * 2 < samples) return seen;
    const out: Measured = {};
    // half of what was met must say it: one mapped block must not widen a whole street
    if (widths.length * 2 >= met) out.w = median(widths);
    if (lanes.length * 2 >= met) out.lanes = median(lanes);
    if (bands.length * 2 >= met) { out.band = median(bands); out.shift = median(shifts); }
    const [split, n] = [...splits].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
    if (n * 2 >= met) out.split = split.split('|').map(Number) as [number, number];
    return { ...out, ...seen };
  };
}

/** one line of paint along a street: `at` metres left of its middle (negative: right); `centre`: the line between the two directions */
export interface LaneLine { at: number; centre: boolean }

/**
 * Where the lines between the lanes lie, for a street `w` wide: on a oneway street between all of them, on a two-way street also the centre
 * line between the directions (traffic on the right: the lanes against the line lie on its left). Undefined where that is not known (an odd
 * count both ways without `lanes:forward`/`backward`), for a single lane, or where the lanes would come out narrower than MIN_LANE_M.
 */
export function laneLines(oneway: number, m: Measured, w: number): { lines: LaneLine[]; centres: number[]; along: number } | undefined {
  const n = m.lanes;
  if (!n || n < 2) return undefined;
  const band = Math.min(m.band ?? w, w);
  // the band stays on the carriageway, whatever the shift says
  const mid = Math.max(-(w - band) / 2, Math.min((w - band) / 2, m.band !== undefined ? (m.shift ?? 0) : 0));
  let back: number, total: number, along: number;
  if (oneway !== 0) { back = -1; total = n; along = oneway > 0 ? n : 0; } else {
    const split: [number, number] | undefined = m.split && m.split[0] + m.split[1] === n ? m.split : n % 2 === 0 ? [n / 2, n / 2] : undefined;
    if (!split) return undefined;
    [back, total, along] = [split[1], n, split[0]];
  }
  const lane = band / total;
  if (lane < MIN_LANE_M) return undefined;
  const left = mid + band / 2;
  const lines: LaneLine[] = [];
  for (let k = 1; k < total; k++) lines.push({ at: left - k * lane, centre: k === back });
  /** the lanes' middles from the line's left to its right; the last `along` lanes carry the traffic along it */
  return { lines, centres: Array.from({ length: total }, (_, k) => left - (k + 0.5) * lane), along };
}
