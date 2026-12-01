// Bridge deck geometry: a road, path or railway line over terrain becomes a slab with parapets and piers.
// Pure functions in local metres (x east, y north, z up, z = height above sea level as the terrain model gives it); no three.js, no map.
//
// Model: the deck runs from the ground at one end to the ground at the other (a straight ramp in height), is lifted where the terrain
// between would poke through it, and is smoothed. Piers stand where the deck is high over the ground. OpenStreetMap carries no heights
// of bridges, so this is what a bridge looks like when all one knows is where its ends are.

export type XY = [number, number];
export type BridgeKind = 'road' | 'path' | 'rail';
/** the centre line pattern: dash and gap lengths in metres, as the flat road markings have them (layers/verkehr/strassenmarkierungen.ts) */
export type Mid = '' | 'a' | 'b' | 'c' | 'd';
export const MID_PATTERN: Record<Exclude<Mid, ''>, [number, number]> = { a: [3, 6], b: [4, 8], c: [6, 12], d: [2, 6] };
/** width of a centre line dash (m) and how far it lies over the surface */
export const MID_W = 0.18;
const MARK_LIFT = 0.03;
export type Rgb = [number, number, number];

export interface DeckInput {
  /** the centre line in metres, at least two points */
  pts: XY[];
  /** the width of the carriageway (rail: of the track bed) in metres */
  width: number;
  kind: BridgeKind;
  /** the centre line on the surface; empty (or a path, a railway): none */
  mid?: Mid;
  /** the height of the deck surface at the start and at the end of the line, where it is not the ground under it (a piece of a longer bridge) */
  ends?: [number, number];
  /** terrain height under a place in metres */
  ground: (x: number, y: number) => number;
}

export interface DeckMesh {
  /** triangles, 9 floats each */
  pos: Float32Array;
  /** one colour per vertex */
  col: Float32Array;
  /** flat normals, one per vertex */
  nor: Float32Array;
  /** length of the line in metres */
  length: number;
  piers: number;
}

/** density of the centre line, so that the deck follows the terrain (m) */
export const STEP_M = 6;
/** the deck stands this much above the ground at its ends (m) */
export const LIFT_M = 0.12;
/** least clearance between deck top and ground where the terrain would poke through (m) */
export const MIN_CLEAR_M = 1.0;
/** the terrain model is flat at 0 on the sea: ground at or below this is open water (m) */
export const SEA_M = 0.5;
/** a stretch of sea this long needs ships to pass under: the deck arches over it (m) */
export const SEA_SPAN_M = 150;
/** the arch over a stretch of sea: this share of its length, at most so high (m) */
const ARCH_SHARE = 0.035;
const ARCH_MAX_M = 45;
/** over a stretch of sea longer than this there are no piers but near its ends: a long span is hung from towers or arched, not set on legs every 32 m (m) */
export const OPEN_WATER_M = 300;
const OPEN_WATER_EDGE_M = 60;
/** a pier is built where the underside is this high over the ground (m) */
export const PIER_FROM_M = 2.5;
/** wanted distance between piers (m); shorter bridges have none */
export const PIER_SPACING_M = 32;
const PARAPET_H = 0.95;
const PARAPET_W = 0.3;

/** linear colours, as the stage lights them (they come out about 1.4 times brighter, see LOOK_GAIN in bruecken.ts): the road as dark as the flat asphalt of the map */
export const COLOURS = {
  road: [0.013, 0.016, 0.025] as Rgb,
  path: [0.04, 0.038, 0.036] as Rgb,
  rail: [0.03, 0.029, 0.029] as Rgb,
  concrete: [0.13, 0.13, 0.14] as Rgb,
  parapet: [0.17, 0.17, 0.18] as Rgb,
  pier: [0.12, 0.12, 0.13] as Rgb,
  mark: [0.4, 0.42, 0.46] as Rgb,
  bore: [0.003, 0.003, 0.004] as Rgb,
};

const THICKNESS: Record<BridgeKind, number> = { road: 1.1, path: 0.6, rail: 1.3 };

/** the line cut into pieces of at most `step`, with its length along the line at every point */
export function densify(pts: readonly XY[], step = STEP_M): { p: XY[]; s: number[] } {
  const p: XY[] = [pts[0]!];
  const s = [0];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d < 1e-6) continue;
    const n = Math.max(1, Math.ceil(d / step));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      p.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      s.push(s[s.length - 1]! + d / n);
    }
  }
  return { p, s };
}

/** the height of the deck surface at every point: the ramp between the ground at the ends, lifted over the terrain between, then smoothed with the ends held */
export function deckLevels(ground: readonly number[], s: readonly number[], ends?: readonly [number, number]): number[] {
  const n = ground.length;
  const len = s[n - 1]! || 1;
  // the ends rest on the ground, unless the piece runs on into another (`ends`: the heights worked out for the whole run, see levels.ts)
  const g0 = ends ? ends[0] : ground[0]! + LIFT_M, g1 = ends ? ends[1] : ground[n - 1]! + LIFT_M;
  let z = ground.map((g, i) => (i === 0 ? g0 : i === n - 1 ? g1 : Math.max(g0 + (g1 - g0) * (s[i]! / len), g + MIN_CLEAR_M)));
  for (let pass = 0; pass < 3; pass++) {
    const next = z.slice();
    for (let i = 1; i < n - 1; i++) next[i] = (z[i - 1]! + 2 * z[i]! + z[i + 1]!) / 4;
    z = next;
  }
  // over the open sea ships pass under: the deck arches over every long stretch of it (the ends of the stretch stay where they are)
  for (const [from, to] of seaRuns(ground, s, SEA_SPAN_M)) {
    const span = s[to]! - s[from]!;
    const lift = Math.min(ARCH_MAX_M, ARCH_SHARE * span);
    for (let i = from; i <= to; i++) z[i] = z[i]! + lift * Math.sin((Math.PI * (s[i]! - s[from]!)) / span);
  }
  // a smoothed deck must not sink into the terrain
  for (let i = 1; i < n - 1; i++) z[i] = Math.max(z[i]!, ground[i]! + MIN_CLEAR_M * 0.6);
  return z;
}

/** The index ranges [first, last] of the stretches over open sea (ground at sea level) that are at least `minLength` metres long. */
export function seaRuns(ground: readonly number[], s: readonly number[], minLength: number): [number, number][] {
  const out: [number, number][] = [];
  let from = -1;
  for (let i = 0; i <= ground.length; i++) {
    const sea = i < ground.length && ground[i]! <= SEA_M;
    if (sea && from < 0) from = i;
    if (!sea && from >= 0) {
      const last = i - 1;
      if (last > from && s[last]! - s[from]! >= minLength) out.push([from, last]);
      from = -1;
    }
  }
  return out;
}

/** unit normals to the left of the line at every point, joined at the corners (the join is capped, so a sharp bend does not spike) */
export function sideNormals(p: readonly XY[]): XY[] {
  const n = p.length;
  const seg: XY[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = p[i + 1]![0] - p[i]![0], dy = p[i + 1]![1] - p[i]![1];
    const l = Math.hypot(dx, dy) || 1;
    seg.push([-dy / l, dx / l]);
  }
  return p.map((_, i) => {
    const a = seg[Math.max(0, i - 1)]!, b = seg[Math.min(seg.length - 1, i)]!;
    let x = a[0] + b[0], y = a[1] + b[1];
    const l = Math.hypot(x, y);
    if (l < 1e-6) return a;
    x /= l; y /= l;
    // the miter length 1/cos, capped
    const k = Math.min(1.6, 1 / Math.max(0.3, x * a[0] + y * a[1]));
    return [x * k, y * k] as XY;
  });
}

class Soup {
  pos: number[] = [];
  col: number[] = [];
  nor: number[] = [];

  /** a triangle whose normal faces `hint` */
  tri(a: readonly number[], b: readonly number[], c: readonly number[], rgb: Rgb, hint: readonly number[]) {
    const ux = b[0]! - a[0]!, uy = b[1]! - a[1]!, uz = b[2]! - a[2]!;
    const vx = c[0]! - a[0]!, vy = c[1]! - a[1]!, vz = c[2]! - a[2]!;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) return;
    nx /= l; ny /= l; nz /= l;
    let [p, q, r] = [a, b, c];
    if (nx * hint[0]! + ny * hint[1]! + nz * hint[2]! < 0) { [q, r] = [r, q]; nx = -nx; ny = -ny; nz = -nz; }
    for (const v of [p, q, r]) {
      this.pos.push(v[0]!, v[1]!, v[2]!);
      this.col.push(rgb[0], rgb[1], rgb[2]);
      this.nor.push(nx, ny, nz);
    }
  }

  quad(a: readonly number[], b: readonly number[], c: readonly number[], d: readonly number[], rgb: Rgb, hint: readonly number[]) {
    this.tri(a, b, c, rgb, hint);
    this.tri(a, c, d, rgb, hint);
  }

  /** a box standing on the line: centre (x, y), `along` its heading (unit), `across` to the left, extent half-sizes, z from `z0` to `z1` */
  box(x: number, y: number, along: XY, hw: number, hl: number, z0: number, z1: number, rgb: Rgb) {
    const [ax, ay] = along;
    const [nx, ny] = [-ay, ax];
    const c = (sl: number, sw: number, z: number) => [x + ax * hl * sl + nx * hw * sw, y + ay * hl * sl + ny * hw * sw, z];
    const mid = [x, y, (z0 + z1) / 2];
    const out = (pt: number[]) => [pt[0]! - mid[0]!, pt[1]! - mid[1]!, pt[2]! - mid[2]!];
    const faces: number[][][] = [
      [c(-1, -1, z1), c(1, -1, z1), c(1, 1, z1), c(-1, 1, z1)],
      [c(-1, -1, z0), c(1, -1, z0), c(1, 1, z0), c(-1, 1, z0)],
      [c(-1, 1, z0), c(1, 1, z0), c(1, 1, z1), c(-1, 1, z1)],
      [c(-1, -1, z0), c(1, -1, z0), c(1, -1, z1), c(-1, -1, z1)],
      [c(1, -1, z0), c(1, 1, z0), c(1, 1, z1), c(1, -1, z1)],
      [c(-1, -1, z0), c(-1, 1, z0), c(-1, 1, z1), c(-1, -1, z1)],
    ];
    for (const f of faces) {
      const centre = [0, 1, 2].map((k) => (f[0]![k]! + f[1]![k]! + f[2]![k]! + f[3]![k]!) / 4);
      this.quad(f[0]!, f[1]!, f[2]!, f[3]!, rgb, out(centre));
    }
  }
}

/** The mesh of one bridge, or null where there is nothing to build (a line shorter than a metre). */
export function buildDeck(input: DeckInput): DeckMesh | null {
  const { p, s } = densify(input.pts);
  if (p.length < 2) return null;
  const n = p.length;
  const length = s[n - 1]!;
  if (length < 1) return null;
  const ground = p.map(([x, y]) => input.ground(x, y));
  const top = deckLevels(ground, s, input.ends);
  const nm = sideNormals(p);
  const w = input.width / 2;
  const thick = THICKNESS[input.kind];
  const surface = COLOURS[input.kind];
  const out = new Soup();
  const L = (i: number, z: number) => [p[i]![0] + nm[i]![0] * w, p[i]![1] + nm[i]![1] * w, z];
  const R = (i: number, z: number) => [p[i]![0] - nm[i]![0] * w, p[i]![1] - nm[i]![1] * w, z];
  const UP = [0, 0, 1], DOWN = [0, 0, -1];

  for (let i = 0; i < n - 1; i++) {
    const j = i + 1;
    out.quad(L(i, top[i]!), R(i, top[i]!), R(j, top[j]!), L(j, top[j]!), surface, UP);
    out.quad(L(i, top[i]! - thick), R(i, top[i]! - thick), R(j, top[j]! - thick), L(j, top[j]! - thick), COLOURS.concrete, DOWN);
    out.quad(L(i, top[i]!), L(j, top[j]!), L(j, top[j]! - thick), L(i, top[i]! - thick), COLOURS.concrete, [nm[i]![0], nm[i]![1], 0]);
    out.quad(R(i, top[i]!), R(j, top[j]!), R(j, top[j]! - thick), R(i, top[i]! - thick), COLOURS.concrete, [-nm[i]![0], -nm[i]![1], 0]);
  }

  // the centre line: dashes laid on the surface, centred on the bridge
  if (input.mid && input.kind === 'road') {
    const [dash, gap] = MID_PATTERN[input.mid];
    const count = Math.floor((length + gap) / (dash + gap));
    const first = (length - (count * dash + (count - 1) * gap)) / 2;
    const at = (d: number) => {
      let i = 0;
      while (i < n - 2 && s[i + 1]! < d) i++;
      const t = Math.min(1, Math.max(0, (d - s[i]!) / ((s[i + 1]! - s[i]!) || 1)));
      const mix = (a: number, b: number) => a + (b - a) * t;
      return { x: mix(p[i]![0], p[i + 1]![0]), y: mix(p[i]![1], p[i + 1]![1]), z: mix(top[i]!, top[i + 1]!) + MARK_LIFT, nx: mix(nm[i]![0], nm[i + 1]![0]), ny: mix(nm[i]![1], nm[i + 1]![1]) };
    };
    for (let k = 0; k < count; k++) {
      const from = first + k * (dash + gap), to = from + dash;
      // along the way a dash passes the line's vertices: one strip piece between each
      const stops = [from, ...s.filter((d) => d > from && d < to), to].map(at);
      for (let j = 0; j < stops.length - 1; j++) {
        const [a, b] = [stops[j]!, stops[j + 1]!];
        const h = MID_W / 2;
        out.quad([a.x + a.nx * h, a.y + a.ny * h, a.z], [a.x - a.nx * h, a.y - a.ny * h, a.z], [b.x - b.nx * h, b.y - b.ny * h, b.z], [b.x + b.nx * h, b.y + b.ny * h, b.z], COLOURS.mark, UP);
      }
    }
  }

  // parapets (a thin railing on a path, none on a railway)
  if (input.kind !== 'rail') {
    const pw = input.kind === 'path' ? 0.12 : PARAPET_W;
    const ph = input.kind === 'path' ? 1.1 : PARAPET_H;
    for (const side of [1, -1]) {
      const at = (i: number, off: number, z: number) => [p[i]![0] + nm[i]![0] * side * (w - off), p[i]![1] + nm[i]![1] * side * (w - off), z];
      for (let i = 0; i < n - 1; i++) {
        const j = i + 1;
        const outward = [nm[i]![0] * side, nm[i]![1] * side, 0];
        const inward = [-outward[0]!, -outward[1]!, 0];
        out.quad(at(i, 0, top[i]!), at(j, 0, top[j]!), at(j, 0, top[j]! + ph), at(i, 0, top[i]! + ph), COLOURS.parapet, outward);
        out.quad(at(i, pw, top[i]!), at(j, pw, top[j]!), at(j, pw, top[j]! + ph), at(i, pw, top[i]! + ph), COLOURS.parapet, inward);
        out.quad(at(i, 0, top[i]! + ph), at(j, 0, top[j]! + ph), at(j, pw, top[j]! + ph), at(i, pw, top[i]! + ph), COLOURS.parapet, UP);
      }
    }
  }

  // piers where the deck is high over the ground
  let piers = 0;
  const open = seaRuns(ground, s, OPEN_WATER_M).map(([a, b]) => [s[a]! + OPEN_WATER_EDGE_M, s[b]! - OPEN_WATER_EDGE_M] as [number, number]);
  if (length >= PIER_SPACING_M * 0.8) {
    const count = Math.max(1, Math.round(length / PIER_SPACING_M));
    for (let k = 1; k < count; k++) {
      const target = (length * k) / count;
      if (open.some(([a, b]) => target > a && target < b)) continue;
      let i = 0;
      while (i < n - 2 && s[i + 1]! < target) i++;
      const t = Math.min(1, Math.max(0, (target - s[i]!) / ((s[i + 1]! - s[i]!) || 1)));
      const x = p[i]![0] + (p[i + 1]![0] - p[i]![0]) * t, y = p[i]![1] + (p[i + 1]![1] - p[i]![1]) * t;
      const z = top[i]! + (top[i + 1]! - top[i]!) * t - thick;
      const g = input.ground(x, y);
      if (z - g < PIER_FROM_M) continue;
      const dx = p[i + 1]![0] - p[i]![0], dy = p[i + 1]![1] - p[i]![1];
      const l = Math.hypot(dx, dy) || 1;
      out.box(x, y, [dx / l, dy / l], Math.min(w * 0.55, 3.2), 0.8, g - 0.6, z + 0.05, COLOURS.pier);
      piers++;
    }
  }

  return { pos: new Float32Array(out.pos), col: new Float32Array(out.col), nor: new Float32Array(out.nor), length, piers };
}

/** A portal's input: where the tunnel comes up to the ground. */
export interface PortalInput {
  /** the place at the ground where the tunnel starts, metres */
  at: XY;
  /** unit vector pointing into the tunnel */
  into: XY;
  width: number;
  kind: BridgeKind;
  /** terrain height at `at` */
  ground: number;
}

/** headroom of the opening and the height of the headwall over the ground (m) */
const OPENING: Record<BridgeKind, number> = { road: 4.8, path: 3, rail: 5.6 };

/**
 * The structure at a tunnel mouth: a concrete frame (two pillars and a lintel) with the dark bore in it, and a short lining going into the hill.
 * The terrain has no cut here, so the lining keeps the ground behind the opening from showing through where the hillside is low.
 */
export function buildPortal(input: PortalInput): Pick<DeckMesh, 'pos' | 'col' | 'nor'> {
  const { at: [x, y], into, width, kind, ground } = input;
  const open = OPENING[kind];
  const w = width / 2 + (kind === 'rail' ? 0.4 : 0.3);
  const out = new Soup();
  const [hx, hy] = into;
  const side = [-hy, hx];
  const slab = 0.7;
  const top = ground + open + 1.2;
  const mid = (d: number, o = 0): XY => [x + hx * d + side[0]! * o, y + hy * d + side[1]! * o];
  const pillar = 1.1;
  for (const sgn of [1, -1]) {
    const c = mid(slab, sgn * (w + pillar / 2));
    out.box(c[0], c[1], into, pillar / 2, slab, ground - 0.6, top, COLOURS.concrete);
  }
  const lintel = mid(slab);
  out.box(lintel[0], lintel[1], into, w + pillar, slab, ground + open, top, COLOURS.concrete);
  // the dark bore, a little inside the frame, facing out
  const b = (o: number, z: number) => [x + hx * (slab * 1.4) + side[0]! * o, y + hy * (slab * 1.4) + side[1]! * o, z];
  out.quad(b(-w, ground), b(w, ground), b(w, ground + open), b(-w, ground + open), COLOURS.bore, [-hx, -hy, 0]);
  // the lining: walls and roof going into the hill
  const len = 9;
  for (const sgn of [1, -1]) {
    const c = mid(slab * 2 + len / 2, sgn * (w + 0.25));
    out.box(c[0], c[1], into, 0.25, len / 2, ground - 0.3, ground + open + 0.5, COLOURS.pier);
  }
  const roof = mid(slab * 2 + len / 2);
  out.box(roof[0], roof[1], into, w + 0.5, len / 2, ground + open, ground + open + 0.5, COLOURS.pier);
  return { pos: new Float32Array(out.pos), col: new Float32Array(out.col), nor: new Float32Array(out.nor) };
}
