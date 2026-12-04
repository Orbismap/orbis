// Which shapes of a place belong together: the venue is the group of shapes that lie within a few metres of each other around the main
// building. What stands further off (a house with a few mapped rooms of its own) stays part of the basemap. Pure, local metres.
import { inFootprint } from '../../data/landmarks';
import type { XY } from '../../render/roadgeom';
import { VENUE_REACH_M } from './measures';

/** the rings or lines of one object */
export type Shape = readonly (readonly XY[])[];
interface Boxed { shape: Shape; box: [number, number, number, number] }

function boxed(shape: Shape): Boxed {
  const box: Boxed['box'] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const line of shape) {
    for (const [x, y] of line) {
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
    }
  }
  return { shape, box };
}

const toSegment = (p: XY, a: XY, b: XY) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
};
const side = (a: XY, b: XY, c: XY) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
const cross = (a: XY, b: XY, c: XY, d: XY) => side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
const closed = (line: readonly XY[]) => line.length > 3 && line[0]![0] === line[line.length - 1]![0] && line[0]![1] === line[line.length - 1]![1];
const contains = (shape: Shape, p: XY) => shape.some((ring) => closed(ring) && inFootprint(p[0], p[1], [[ring as XY[]]]));

function touches(a: Shape, b: Shape, reach: number): boolean {
  if (a.some((l) => l.length && contains(b, l[0]!)) || b.some((l) => l.length && contains(a, l[0]!))) return true;
  for (const la of a) {
    for (const lb of b) {
      for (let i = 0; i < la.length; i++) {
        for (let j = 0; j < lb.length; j++) {
          const p = la[i]!, q = lb[j]!, p2 = la[i + 1], q2 = lb[j + 1];
          if (q2 ? toSegment(p, q, q2) <= reach : Math.hypot(p[0] - q[0], p[1] - q[1]) <= reach) return true;
          if (p2 && toSegment(q, p, p2) <= reach) return true;
          if (p2 && q2 && cross(p, p2, q, q2)) return true;
        }
      }
    }
  }
  return false;
}

const near = (a: Boxed, b: Boxed, reach: number) =>
  a.box[0] <= b.box[2] + reach && b.box[0] <= a.box[2] + reach && a.box[1] <= b.box[3] + reach && b.box[1] <= a.box[3] + reach && touches(a.shape, b.shape, reach);

export interface Venue {
  /** the indices of the shapes that belong to it */
  members: Set<number>;
  /** whether anything of these lines or points lies on the venue or within reach of it */
  reaches(shape: Shape): boolean;
  /** metres from a point to the nearest member, 0 on one */
  distance(p: XY): number;
  /** x0, y0, x1, y1 of all members */
  box: [number, number, number, number];
}

/** The group around `shapes[seed]`: every shape within reach of one already in it. */
export function venueOf(shapes: readonly Shape[], seed: number, reach = VENUE_REACH_M): Venue {
  const all = shapes.map(boxed);
  const members = new Set<number>(), open: number[] = [];
  const join = (i: number) => { members.add(i); open.push(i); };
  if (all[seed]) join(seed);
  while (open.length) {
    const from = all[open.pop()!]!;
    all.forEach((s, i) => { if (!members.has(i) && near(from, s, reach)) join(i); });
  }
  const inside = [...members].map((i) => all[i]!);
  const box = inside.reduce<Venue['box']>((b, s) => [Math.min(b[0], s.box[0]), Math.min(b[1], s.box[1]), Math.max(b[2], s.box[2]), Math.max(b[3], s.box[3])], [Infinity, Infinity, -Infinity, -Infinity]);
  return {
    members, box,
    reaches(shape) {
      const s = boxed(shape);
      return inside.some((m) => near(s, m, reach));
    },
    distance(p) {
      let best = Infinity;
      for (const { shape } of inside) {
        if (contains(shape, p)) return 0;
        for (const line of shape) {
          for (let i = 0; i < line.length; i++) {
            const a = line[i]!, b = line[i + 1] ?? a;
            best = Math.min(best, toSegment(p, a, b));
          }
        }
      }
      return best;
    },
  };
}

/** Every group of shapes that hang together, each shape in exactly one. */
export function venuesOf(shapes: readonly Shape[], reach = VENUE_REACH_M): Venue[] {
  const seen = new Set<number>(), out: Venue[] = [];
  shapes.forEach((_, i) => {
    if (seen.has(i)) return;
    const venue = venueOf(shapes, i, reach);
    for (const m of venue.members) seen.add(m);
    out.push(venue);
  });
  return out;
}
