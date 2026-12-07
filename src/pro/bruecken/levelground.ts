// The height the streets are built at: the elevation model read smoothly. The model follows every bump (parked cars, kerbs, rubble, noise); a road does not.
// Every place takes the mean of the ground around it, so a road runs straight, a slope stays a slope, and streets that meet have one height there.
// What is far off the middle of the readings (a wall, a quay, a pit) does not count: a road beside a river is not pulled down to it.
// The terrain is then shaped to the streets (`streetbeds.ts`). Pure: no three.js, no map.
import type { XY } from './deck';

/** the mean is taken over the place and these rings: radius (m), points */
const RINGS: readonly (readonly [number, number])[] = [[6, 6], [12, 8], [18, 10]];
/** a reading counts less the further it is off the middle one, not at all from this on (m) */
const OFF_M = 1.5;
/** the heights are worked out on a grid of about this size, fixed on the earth: the same whatever the build's origin (degrees of latitude, of longitude) */
const CELL_LAT = 6 / 111_200;
const CELL_LNG = 9.75e-5;

const OFFSETS: readonly XY[] = RINGS.flatMap(([r, n]) => Array.from({ length: n }, (_, k): XY => [r * Math.cos((2 * Math.PI * k) / n), r * Math.sin((2 * Math.PI * k) / n)]));

/** The smooth height at one place of `ground`. */
export function smoothAt(ground: (x: number, y: number) => number, x: number, y: number): number {
  const h = [ground(x, y), ...OFFSETS.map(([dx, dy]) => ground(x + dx, y + dy))];
  // the middle of all readings, not the place's own: a hole or a heap right under the road does not carry it along
  const mid = [...h].sort((a, b) => a - b)[h.length >> 1]!;
  let sum = 0, weight = 0;
  for (const v of h) {
    const w = 1 - ((v - mid) / OFF_M) ** 2;
    if (!(w > 0)) continue;
    sum += v * w * w;
    weight += w * w;
  }
  return weight ? sum / weight : mid;
}

/** `ground` (local metres) read smoothly, for a build with these frames. */
export function levelGround(ground: (x: number, y: number) => number, toLocal: (p: readonly [number, number]) => XY, fromLocal: (p: XY) => [number, number]): (x: number, y: number) => number {
  const nodes = new Map<number, number>();
  const node = (i: number, j: number) => {
    const key = i * 4_194_304 + j;
    let h = nodes.get(key);
    if (h === undefined) {
      const [x, y] = toLocal([i * CELL_LNG, j * CELL_LAT]);
      nodes.set(key, (h = smoothAt(ground, x, y)));
    }
    return h;
  };
  return (x, y) => {
    const [lng, lat] = fromLocal([x, y]);
    const u = lng / CELL_LNG, v = lat / CELL_LAT;
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
    return (node(i, j) * (1 - a) + node(i + 1, j) * a) * (1 - b) + (node(i, j + 1) * (1 - a) + node(i + 1, j + 1) * a) * b;
  };
}

/** how strongly a point holds to its own height against its neighbours', and how often the heights are evened out */
const HOLD = 0.04;
const ROUNDS = 60;
/** points this near are one point of the net (m) */
const SHARED_M = 0.5;

/**
 * Evens out the heights along the whole street net at once: each point goes towards its neighbours', holding a little to its own; streets that share a point
 * share its height. `fixed` points (on a ramp, a deck) keep theirs and the others run onto them. Changes `z` in place.
 */
export function evenOut(ways: readonly { p: readonly XY[]; z: number[]; fixed: readonly boolean[] }[]): void {
  const ids = new Map<string, number>();
  const start: number[] = [], held: boolean[] = [], near: [number, number][][] = [];
  const of = ways.map((w) => w.p.map(([x, y], i) => {
    const key = `${Math.round(x / SHARED_M)},${Math.round(y / SHARED_M)}`;
    let id = ids.get(key);
    // another height at the same place is another point (one way over another)
    if (id !== undefined && Math.abs(start[id]! - w.z[i]!) > OFF_M) id = undefined;
    if (id === undefined) {
      id = start.length;
      ids.set(key, id);
      start.push(w.z[i]!);
      held.push(false);
      near.push([]);
    }
    if (w.fixed[i]) { held[id] = true; start[id] = w.z[i]!; }
    return id;
  }));
  ways.forEach((w, k) => {
    for (let i = 0; i + 1 < w.p.length; i++) {
      const [a, b] = [of[k]![i]!, of[k]![i + 1]!];
      if (a === b) continue;
      const weight = 1 / Math.max(1, Math.hypot(w.p[i + 1]![0] - w.p[i]![0], w.p[i + 1]![1] - w.p[i]![1]));
      near[a]!.push([b, weight]);
      near[b]!.push([a, weight]);
    }
  });
  let now = start.slice();
  for (let round = 0; round < ROUNDS; round++) {
    now = now.map((v, i) => {
      // an end has one neighbour only: it stays, or the end of a slope would be pulled in
      if (held[i] || near[i]!.length < 2) return v;
      let sum = 0, all = 0;
      for (const [j, w] of near[i]!) { sum += now[j]! * w; all += w; }
      return (HOLD * start[i]! + sum / all) / (1 + HOLD);
    });
  }
  ways.forEach((w, k) => w.p.forEach((_, i) => { w.z[i] = now[of[k]![i]!]!; }));
}
