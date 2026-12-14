// Geometry of the markings, in local metres (x east, y north): zebra stripes, hatching and the travel direction of an arrow.

/** metres per degree around Berlin */
export const KX = 111320 * Math.cos((52.5 * Math.PI) / 180);
export const KY = 111320;
export const toM = ([lon, lat]) => [lon * KX, lat * KY];
export const toLL = ([x, y]) => [Math.round((x / KX) * 1e7) / 1e7, Math.round((y / KY) * 1e7) / 1e7];

const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const mul = (a, s) => [a[0] * s, a[1] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
export const unit = (a) => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };

// ---- arrows
/**
 * pictogram code -> the directions as the arrows of the road network have them (s straight on, l, r, ls, sr, lr); checked against the data: which side the
 * arrows of the neighbouring lanes stand on
 */
export const ARROWS = { 'RP-1': 's', 'RP-2': 'ls', 'RP-3': 'sr', 'RP-4': 'l', 'RP-5': 'r', 'RP-6': 'lr' };
/** 'RMS RP-4 5.00m' -> 'RP-4'; other pictograms and the lane-end arrows -> undefined */
export const arrowCode = (s) => /\b(RP-[1-6])\b/.exec(s ?? '')?.[1];

/** degrees clockwise from north of a unit vector */
export const bearing = ([x, y]) => (Math.round((Math.atan2(x, y) * 180) / Math.PI) + 360) % 360;

/**
 * The driving direction a stop line stands for: the pedestrian crossing lies just beyond it. `crossings` are the segments around it.
 * Undefined when there is a crossing on neither side or on both.
 */
export function stopDirection([a, b], crossings, reach = 8) {
  const along = unit(sub(b, a));
  const n = [-along[1], along[0]];
  const mid = mul(add(a, b), 0.5);
  const half = Math.hypot(b[0] - a[0], b[1] - a[1]) / 2;
  const sides = new Set();
  for (const [p, q] of crossings) {
    if (Math.abs(dot(unit(sub(q, p)), along)) < 0.8) continue;
    const w = sub(mul(add(p, q), 0.5), mid);
    const off = dot(w, n);
    if (Math.abs(off) <= reach && Math.abs(off) > 0.3 && Math.abs(dot(w, along)) <= half + 4) sides.add(Math.sign(off));
  }
  return sides.size === 1 ? mul(n, [...sides][0]) : undefined;
}

/**
 * Which way an arrow points: along the lane line beside it, towards the nearer stop line ahead (arrows are painted before the junction).
 * `axis` is the unit vector of that lane line, `stops` are stop line segments
 * `[a, b, direction?]`; a line that stands for the other direction is passed over. Returns the unit vector, or undefined when no line says it.
 */
export function heading(at, axis, stops, reach = 120) {
  let best, dist = reach;
  for (const sign of [1, -1]) {
    const d = mul(axis, sign);
    for (const [a, b, goes] of stops) {
      if (goes && dot(goes, d) < 0) continue;
      const e = sub(b, a);
      const den = cross(d, e);
      if (Math.abs(den) < 1e-6 || Math.abs(dot(d, unit(e))) > 0.7) continue;
      const w = sub(a, at);
      const t = cross(w, e) / den;
      const u = cross(w, d) / den;
      const slack = 1 / (Math.hypot(e[0], e[1]) || 1);
      if (t > 0 && t < dist && u > -slack && u < 1 + slack) { dist = t; best = d; }
    }
  }
  return best;
}

/** Keeps the part of a ring with dot(p, n) <= c (Sutherland-Hodgman against one half plane). */
function clip(ring, n, c) {
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const da = dot(a, n) - c, db = dot(b, n) - c;
    if (da <= 0) out.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) out.push(add(a, mul(sub(b, a), da / (da - db))));
  }
  return out;
}

/** direction of the longest edge of a ring */
function longAxis(ring) {
  let best = [1, 0], len = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const e = sub(ring[i + 1], ring[i]);
    const l = Math.hypot(e[0], e[1]);
    if (l > len) { len = l; best = unit(e); }
  }
  return best;
}

/**
 * Stripes across an area, cut to its outline. `turnBy` = 0 gives zebra stripes (bars lying across the long side of the crossing),
 * 45 degrees gives the hatching of a restricted area.
 */
export function stripes(ring, { width = 0.5, gap = 0.5, turnBy = 0 } = {}) {
  const a = longAxis(ring);
  const c = Math.cos(turnBy), s = Math.sin(turnBy);
  const n = [a[0] * c - a[1] * s, a[0] * s + a[1] * c];
  const open = ring.slice(0, -1);
  const at = open.map((p) => dot(p, n));
  const from = Math.min(...at), to = Math.max(...at);
  const out = [];
  for (let x = from + gap / 2; x < to; x += width + gap) {
    const part = clip(clip(open, n, x + width), mul(n, -1), -x);
    if (part.length >= 3) out.push([...part, part[0]]);
  }
  return out;
}
