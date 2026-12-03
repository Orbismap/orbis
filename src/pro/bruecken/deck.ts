// Bridge geometry: a deck (slab with a light fascia, parapets, the markings of the road or the rails of the track) on its profile, piers shaped by
// their height, the ramps on the roads that lead up to a bridge, and tunnel portals.
// Pure functions in local metres (x east, y north, z up, z = height above sea level as the terrain model gives it); no three.js, no map.
// The heights come from profile.ts: this file only builds what it is given.

import { WALL_THICK_M, type WallRun } from './tunnels';
export type XY = [number, number];
export type BridgeKind = 'road' | 'path' | 'rail';
/** the centre line pattern: dash and gap lengths in metres, as the flat road markings have them (layers/verkehr/strassenmarkierungen.ts) */
export type Mid = '' | 'a' | 'b' | 'c' | 'd';
export const MID_PATTERN: Record<Exclude<Mid, ''>, [number, number]> = { a: [3, 6], b: [4, 8], c: [6, 12], d: [2, 6] };
/** width of the centre line (m, as the flat road markings have it) and how far it lies over the surface */
export const MID_W = 0.18;
const MARK_LIFT = 0.03;
export type Rgb = [number, number, number];
const scale = (c: Rgb, k: number): Rgb => [c[0] * k, c[1] * k, c[2] * k];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** how much of the concrete's colour the slab's top keeps (the rest is the asphalt's) */
export const SLAB_CONCRETE = 0.12;

/** density of the centre line, so that the deck follows its profile (m) */
export const STEP_M = 6;
/** a pier is built where the underside is this high over the ground (m) */
export const PIER_FROM_M = 2.2;
/** the gap between two decks side by side that is closed (they are one bridge, mapped as one way per direction) (m) */
export const MERGE_GAP_M = 6;

/** the colours of a deck, linear, as the stage lights them (see `palette`) */
export interface Palette {
  /** kerb: a bridge's (light), groundKerb: a street's at ground level */
  road: Rgb; kerb: Rgb; path: Rgb; mark: Rgb; groundKerb: Rgb; cycle: Rgb; steps: Rgb;
  ballast: Rgb; rail: Rgb; sleeper: Rgb;
  fascia: Rgb; under: Rgb; parapet: Rgb; railing: Rgb; pier: Rgb; wall: Rgb; concrete: Rgb; bore: Rgb;
  /** the top of the slab under the lines of the map: nearly the asphalt, so that where it shows between two carriageways the deck reads as one surface */
  slab: Rgb;
  /** steel (trusses, pylons) and the cables (suspension, stays, hangers) */
  steel: Rgb; cable: Rgb;
}

/** sRGB hex to linear */
const linear = (hex: string): Rgb => {
  const v = (i: number) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return [v(1), v(3), v(5)];
};

/**
 * The stage lights (ambient 1 + sun) show a flat top at about 0.68 of its colour: the colours are raised by that much, so the deck's asphalt has
 * the colour of the flat asphalt it continues (render/roadcolours.ts), the sides come out lighter or darker by the sun.
 */
export const TOP_GAIN = 1 / 0.68;

/** The palette of the decks from the road colours and the structure's own: concrete light on a light map, dark on a dark one. */
export function palette(road: { asphalt: string; mark: string; foot: string; bridgeKerb: string; kerb?: string; cycle?: string }, dark: boolean): Palette {
  const k = (hex: string) => scale(linear(hex), TOP_GAIN);
  const own = dark
    ? { ballast: '#3b3833', rail: '#8a8c90', sleeper: '#2a2622', fascia: '#717a8f', under: '#262c3a', parapet: '#7d8699', railing: '#5a6274', pier: '#222733', wall: '#434a5b', concrete: '#5d6579', steel: '#7f8aa3', cable: '#a3acc0' }
    : { ballast: '#a59e93', rail: '#686a6e', sleeper: '#7a7065', fascia: '#e6e8ec', under: '#9aa0aa', parapet: '#f3f4f6', railing: '#8f96a3', pier: '#8d939d', wall: '#c2c6cd', concrete: '#d6d9de', steel: '#8b95a8', cable: '#616977' };
  return {
    road: k(road.asphalt), kerb: k(road.bridgeKerb), path: k(road.foot), mark: k(road.mark),
    groundKerb: k(road.kerb ?? road.bridgeKerb), cycle: k(road.cycle ?? road.foot), steps: k(dark ? '#5d6a88' : '#bdb5a8'),
    ballast: k(own.ballast), rail: k(own.rail), sleeper: k(own.sleeper), fascia: k(own.fascia), under: k(own.under), parapet: k(own.parapet),
    railing: k(own.railing), pier: k(own.pier), wall: k(own.wall), concrete: k(own.concrete), bore: [0.002, 0.002, 0.003],
    steel: k(own.steel), cable: k(own.cable), slab: mix(k(road.asphalt), k(own.concrete), SLAB_CONCRETE),
  };
}

/** what the tests and a deck without a palette are built with */
export const DEFAULT_PALETTE = palette({ asphalt: '#262a35', mark: '#c3c9d6', foot: '#3b4660', bridgeKerb: '#56627f', kerb: '#364058', cycle: '#35505a' }, true);

/** the slab's thickness by kind (m): the headroom is measured under it */
export const THICKNESS: Record<BridgeKind, number> = { road: 1.4, path: 0.7, rail: 1.8 };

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
    const k = Math.min(1.6, 1 / Math.max(0.3, x * a[0] + y * a[1]));
    return [x * k, y * k] as XY;
  });
}

export class Soup {
  /** surfaces facing up get the normal straight up, whatever their slope: streets that overlap at a junction are lit alike and read as one */
  upright = false;
  pos: number[] = [];
  col: number[] = [];
  nor: number[] = [];

  /** a triangle whose normal faces `hint`; one colour, or one per corner */
  tri(a: readonly number[], b: readonly number[], c: readonly number[], rgb: Rgb | [Rgb, Rgb, Rgb], hint: readonly number[]) {
    const ux = b[0]! - a[0]!, uy = b[1]! - a[1]!, uz = b[2]! - a[2]!;
    const vx = c[0]! - a[0]!, vy = c[1]! - a[1]!, vz = c[2]! - a[2]!;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) return;
    nx /= l; ny /= l; nz /= l;
    const cs: [Rgb, Rgb, Rgb] = typeof rgb[0] === 'number' ? [rgb as Rgb, rgb as Rgb, rgb as Rgb] : (rgb as [Rgb, Rgb, Rgb]);
    let vs: [readonly number[], readonly number[], readonly number[]] = [a, b, c];
    let cc = cs;
    if (nx * hint[0]! + ny * hint[1]! + nz * hint[2]! < 0) { vs = [a, c, b]; cc = [cs[0], cs[2], cs[1]]; nx = -nx; ny = -ny; nz = -nz; }
    if (this.upright && hint[2] === 1) { nx = 0; ny = 0; nz = 1; }
    for (let k = 0; k < 3; k++) {
      const v = vs[k]!, c3 = cc[k]!;
      this.pos.push(v[0]!, v[1]!, v[2]!);
      this.col.push(c3[0], c3[1], c3[2]);
      this.nor.push(nx, ny, nz);
    }
  }

  quad(a: readonly number[], b: readonly number[], c: readonly number[], d: readonly number[], rgb: Rgb | [Rgb, Rgb, Rgb, Rgb], hint: readonly number[]) {
    if (typeof rgb[0] === 'number') { this.tri(a, b, c, rgb as Rgb, hint); this.tri(a, c, d, rgb as Rgb, hint); return; }
    const q = rgb as [Rgb, Rgb, Rgb, Rgb];
    this.tri(a, b, c, [q[0], q[1], q[2]], hint);
    this.tri(a, c, d, [q[0], q[2], q[3]], hint);
  }

  /**
   * A block standing on a place: centre (x, y), `along` its heading (unit), half-sizes across and along at the bottom (z0) and at the top (z1),
   * so it can taper. `shade` darkens the bottom (light does not reach the foot of a pier).
   */
  prism(x: number, y: number, along: XY, bottom: [number, number], top: [number, number], z0: number, z1: number, rgb: Rgb, shade = 1) {
    const [ax, ay] = along;
    const [nx, ny] = [-ay, ax];
    const c = (sl: number, sw: number, up: boolean) => {
      const [hw, hl] = up ? top : bottom;
      return [x + ax * hl * sl + nx * hw * sw, y + ay * hl * sl + ny * hw * sw, up ? z1 : z0];
    };
    const lo = scale(rgb, shade);
    const mid = [x, y, (z0 + z1) / 2];
    const out = (f: number[][]) => [0, 1, 2].map((k) => (f[0]![k]! + f[1]![k]! + f[2]![k]! + f[3]![k]!) / 4 - mid[k]!);
    const top4 = [c(-1, -1, true), c(1, -1, true), c(1, 1, true), c(-1, 1, true)];
    this.quad(top4[0]!, top4[1]!, top4[2]!, top4[3]!, rgb, [0, 0, 1]);
    const sides: [number, number, number, number][] = [[-1, 1, 1, 1], [-1, -1, 1, -1], [1, -1, 1, 1], [-1, -1, -1, 1]];
    for (const [sl0, sw0, sl1, sw1] of sides) {
      const f = [c(sl0, sw0, false), c(sl1, sw1, false), c(sl1, sw1, true), c(sl0, sw0, true)];
      this.quad(f[0]!, f[1]!, f[2]!, f[3]!, [lo, lo, rgb, rgb], out(f));
    }
  }
}

/** the input of a deck, a ramp or anything laid along a line: the line densified, with the height of the top at every point */
export interface DeckInput {
  p: readonly XY[];
  s: readonly number[];
  /** the height of the top surface at every point */
  top: readonly number[];
  /** the terrain under every point */
  ground: readonly number[];
  /** the width of the carriageway (rail: of the track bed) in metres */
  width: number;
  kind: BridgeKind;
  /** the centre line on the surface; empty (or a path, a railway): none */
  mid?: Mid;
  /** the half width on the left and on the right of the line at every point (default width / 2): wider where it meets the deck beside it */
  left?: readonly number[];
  right?: readonly number[];
  /** a parapet on the left / on the right at every point (default: everywhere); where there is none the deck meets the one beside it */
  wallL?: readonly boolean[];
  wallR?: readonly boolean[];
  /** a ramp: its sides are walls down to the ground and it has no underside */
  solid?: boolean;
  /**
   * MapLibre draws the road, kerb, footway and centre line of this deck as lines with a height profile (`lines.ts`): the stage builds the volume only. A
   * deck keeps its slab, whose top lies LIDS_DROP under the surface the lines are drawn at; a ramp has no top at all (the terrain is shaped up to
   * its road). A railway is not drawn by MapLibre, it keeps its ballast and track.
   */
  lines?: boolean;
  /** where piers stand (m along the line) */
  piers?: readonly number[];
  /** the kind the piers are built for (a footway joined to a road stands on the road's piers): `kind` by default */
  pierKind?: BridgeKind;
  pal?: Palette;
}

export interface DeckMesh {
  /** triangles, 9 floats each */
  pos: Float32Array;
  /** one colour per vertex */
  col: Float32Array;
  /** flat normals, one per vertex */
  nor: Float32Array;
  piers: number;
}

/** how far the slab's top lies under the surface of the road line (m): the line is drawn over it, nearer the camera (the fork pulls it) */
export const LIDS_DROP = 0.1;

/** a place along the line: position, height of the top, left normal */
interface At { x: number; y: number; z: number; nx: number; ny: number; tx: number; ty: number; i: number }

function sampler(p: readonly XY[], s: readonly number[], top: readonly number[], nm: readonly XY[]) {
  const n = p.length;
  return (d: number): At => {
    let i = 0;
    let lo = 0, hi = n - 2;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (s[m]! <= d) { i = m; lo = m + 1; } else hi = m - 1; }
    i = Math.min(i, n - 2);
    const t = Math.min(1, Math.max(0, (d - s[i]!) / ((s[i + 1]! - s[i]!) || 1)));
    const mix = (a: number, b: number) => a + (b - a) * t;
    const dx = p[i + 1]![0] - p[i]![0], dy = p[i + 1]![1] - p[i]![1];
    const l = Math.hypot(dx, dy) || 1;
    return { x: mix(p[i]![0], p[i + 1]![0]), y: mix(p[i]![1], p[i + 1]![1]), z: mix(top[i]!, top[i + 1]!), nx: mix(nm[i]![0], nm[i + 1]![0]), ny: mix(nm[i]![1], nm[i + 1]![1]), tx: dx / l, ty: dy / l, i };
  };
}

/** The mesh of a deck or a ramp, or null where there is nothing to build. */
export function buildDeck(input: DeckInput): DeckMesh | null {
  const { p, s, top, ground, kind } = input;
  const n = p.length;
  if (n < 2 || s[n - 1]! < 1) return null;
  const length = s[n - 1]!;
  const nm = sideNormals(p);
  const w = input.width / 2;
  const L = input.left ?? p.map(() => w), R = input.right ?? p.map(() => w);
  const wallL = input.wallL ?? p.map(() => true), wallR = input.wallR ?? p.map(() => true);
  const thick = THICKNESS[kind];
  const C = input.pal ?? DEFAULT_PALETTE;
  const surface = kind === 'rail' ? C.ballast : kind === 'path' ? C.path : C.road;
  const out = new Soup();
  const at = (i: number, off: number, z: number) => [p[i]![0] + nm[i]![0] * off, p[i]![1] + nm[i]![1] * off, z];
  const UP = [0, 0, 1], DOWN = [0, 0, -1];

  for (let i = 0; i < n - 1; i++) {
    const j = i + 1;
    const [zi, zj] = [top[i]!, top[j]!];
    const out3 = [nm[i]![0], nm[i]![1], 0], in3 = [-nm[i]![0], -nm[i]![1], 0];
    if (input.lines && kind !== 'rail') {
      // the slab's top, nearly the asphalt's colour (where it shows between two carriageways it is not a light stripe), under the line that is the road (a ramp has none: it is walls round the terrain's bed)
      if (!input.solid) out.quad(at(i, L[i]!, zi - LIDS_DROP), at(i, -R[i]!, zi - LIDS_DROP), at(j, -R[j]!, zj - LIDS_DROP), at(j, L[j]!, zj - LIDS_DROP), C.slab, UP);
    } else if (kind === 'road' && w > 1.6) {
      // the asphalt of the carriageway, the light kerb of a bridge on the sides that are the bridge's edge (as the flat road markings draw a bridge);
      // where the deck was widened to meet the one beside it, that side has no kerb and the widening is road
      const cw = w - 0.7;
      const kerbL = wallL[i] && wallL[j], kerbR = wallR[i] && wallR[j];
      const [li, lj, ri, rj] = [kerbL ? cw : L[i]!, kerbL ? cw : L[j]!, kerbR ? cw : R[i]!, kerbR ? cw : R[j]!];
      out.quad(at(i, li, zi), at(i, -ri, zi), at(j, -rj, zj), at(j, lj, zj), surface, UP);
      // the kerb, and beyond it (a deck filled out to its mapped area) a sidewalk up to the parapet
      const kerbTo = (h: number) => Math.min(h, w);
      if (kerbL) {
        out.quad(at(i, kerbTo(L[i]!), zi), at(i, cw, zi), at(j, cw, zj), at(j, kerbTo(L[j]!), zj), C.kerb, UP);
        if (L[i]! > w + 0.05 || L[j]! > w + 0.05) out.quad(at(i, Math.max(w, L[i]!), zi), at(i, w, zi), at(j, w, zj), at(j, Math.max(w, L[j]!), zj), C.path, UP);
      }
      if (kerbR) {
        out.quad(at(i, -cw, zi), at(i, -kerbTo(R[i]!), zi), at(j, -kerbTo(R[j]!), zj), at(j, -cw, zj), C.kerb, UP);
        if (R[i]! > w + 0.05 || R[j]! > w + 0.05) out.quad(at(i, -w, zi), at(i, -Math.max(w, R[i]!), zi), at(j, -Math.max(w, R[j]!), zj), at(j, -w, zj), C.path, UP);
      }
    } else out.quad(at(i, L[i]!, zi), at(i, -R[i]!, zi), at(j, -R[j]!, zj), at(j, L[j]!, zj), surface, UP);
    if (input.solid) {
      // a ramp: walls down into the ground
      const gi = Math.min(ground[i]!, zi) - 0.4, gj = Math.min(ground[j]!, zj) - 0.4;
      out.quad(at(i, L[i]!, zi), at(j, L[j]!, zj), at(j, L[j]!, gj), at(i, L[i]!, gi), [C.wall, C.wall, scale(C.wall, 0.6), scale(C.wall, 0.6)], out3);
      out.quad(at(i, -R[i]!, zi), at(j, -R[j]!, zj), at(j, -R[j]!, gj), at(i, -R[i]!, gi), [C.wall, C.wall, scale(C.wall, 0.6), scale(C.wall, 0.6)], in3);
    } else {
      const [bi, bj] = [zi - thick, zj - thick];
      out.quad(at(i, L[i]!, bi), at(i, -R[i]!, bi), at(j, -R[j]!, bj), at(j, L[j]!, bj), C.under, DOWN);
      // the fascia: the light face of the slab's edge, what makes a bridge read from afar
      if (wallL[i] || wallL[j]) out.quad(at(i, L[i]!, zi), at(j, L[j]!, zj), at(j, L[j]!, bj), at(i, L[i]!, bi), C.fascia, out3);
      if (wallR[i] || wallR[j]) out.quad(at(i, -R[i]!, zi), at(j, -R[j]!, zj), at(j, -R[j]!, bj), at(i, -R[i]!, bi), C.fascia, in3);
    }
  }

  // parapets on the outer sides; where the deck meets the one beside it a low median barrier (roads) or nothing
  const parapet = kind === 'road' ? { h: 1.0, w: 0.45, rgb: C.parapet } : { h: 1.1, w: 0.1, rgb: C.railing };
  // a parapet where the deck stands over something: not where it lies on the ground at its end (it would stand on the street like a wall)
  const tall = (i: number) => top[i]! - ground[i]! > (input.solid ? 1.2 : 0.6);
  for (const side of [1, -1]) {
    const half = side > 0 ? L : R;
    const wall = side > 0 ? wallL : wallR;
    for (let i = 0; i < n - 1; i++) {
      const j = i + 1;
      const own = wall[i] && wall[j];
      if (!own && kind !== 'road') continue;
      if (own && (!tall(i) || !tall(j))) continue;
      const spec = own ? parapet : { h: 0.8, w: 0.3, rgb: C.parapet };
      const o = (k: number, off: number) => side * (half[k]! - off);
      const outward = [nm[i]![0] * side, nm[i]![1] * side, 0];
      const inward = [-outward[0]!, -outward[1]!, 0];
      const [zi, zj] = [top[i]!, top[j]!];
      out.quad(at(i, o(i, 0), zi), at(j, o(j, 0), zj), at(j, o(j, 0), zj + spec.h), at(i, o(i, 0), zi + spec.h), spec.rgb, outward);
      out.quad(at(i, o(i, spec.w), zi), at(j, o(j, spec.w), zj), at(j, o(j, spec.w), zj + spec.h), at(i, o(i, spec.w), zi + spec.h), scale(spec.rgb, 0.85), inward);
      out.quad(at(i, o(i, 0), zi + spec.h), at(j, o(j, 0), zj + spec.h), at(j, o(j, spec.w), zj + spec.h), at(i, o(i, spec.w), zi + spec.h), spec.rgb, UP);
    }
  }

  // markings: a ribbon from `from` to `to` (m along) at an offset from the line
  const along = sampler(p, s, top, nm);
  const ribbon = (from: number, to: number, off: number, half: number, lift: number, rgb: Rgb) => {
    const stops = [from, ...s.filter((d) => d > from && d < to), to].map(along);
    for (let k = 0; k < stops.length - 1; k++) {
      const [a, b] = [stops[k]!, stops[k + 1]!];
      const pt = (q: At, o: number) => [q.x + q.nx * o, q.y + q.ny * o, q.z + lift];
      out.quad(pt(a, off + half), pt(a, off - half), pt(b, off - half), pt(b, off + half), rgb, UP);
    }
  };
  if (input.lines && kind !== 'rail') {
    // nothing is laid on the slab: the lines of the map are the road
  } else if (kind === 'road') {
    // the centre line where the road has one (the flat road markings draw no edge lines: neither does the deck)
    if (input.mid) {
      const [dash, gap] = MID_PATTERN[input.mid];
      const count = Math.floor((length + gap) / (dash + gap));
      const first = (length - (count * dash + (count - 1) * gap)) / 2;
      for (let k = 0; k < count; k++) ribbon(first + k * (dash + gap), first + k * (dash + gap) + dash, 0, MID_W / 2, MARK_LIFT, C.mark);
    }
  } else if (kind === 'rail') {
    // the track: sleepers every 2.4 m (a band, at this scale) and two rails
    ribbon(0, length, 0, 1.3, 0.08, C.sleeper);
    for (const sg of [1, -1]) ribbon(0, length, sg * 0.75, 0.05, 0.2, C.rail);
  }

  // piers, shaped by their height and the width they carry
  let piers = 0;
  for (const d of input.piers ?? []) {
    if (input.solid) break;
    const q = along(d);
    const i = q.i;
    const t = Math.min(1, Math.max(0, (d - s[i]!) / ((s[i + 1]! - s[i]!) || 1)));
    const left = L[i]! + (L[i + 1]! - L[i]!) * t, right = R[i]! + (R[i + 1]! - R[i]!) * t;
    const g = ground[i]! + (ground[i + 1]! - ground[i]!) * t;
    const under = q.z - thick;
    if (under - g < PIER_FROM_M) continue;
    // the pier stands under the middle of the deck it carries (which is off the line where the deck was widened to one side)
    const shift = (left - right) / 2;
    const nl = Math.hypot(q.nx, q.ny) || 1;
    const cx = q.x + (q.nx / nl) * shift, cy = q.y + (q.ny / nl) * shift;
    buildPier(out, cx, cy, [q.tx, q.ty], (left + right) / 2, under, g, input.pierKind ?? kind, C);
    piers++;
  }

  return { pos: new Float32Array(out.pos), col: new Float32Array(out.col), nor: new Float32Array(out.nor), piers };
}

/**
 * One pier: a wall under a low or narrow deck, a column with a hammerhead cap under a high narrow one, two columns with a cap beam under a high
 * wide one. Columns taper and grow thicker the higher they are.
 */
export function buildPier(out: Soup, x: number, y: number, along: XY, half: number, under: number, ground: number, kind: BridgeKind, C: Palette = DEFAULT_PALETTE) {
  const h = under - ground;
  const foot = ground - 0.8;
  const capH = Math.min(2.2, 0.9 + h * 0.03);
  const capHalf = Math.max(0.8, half - 0.25);
  const grow = 1 + Math.min(0.5, h * 0.006);
  if (h < 9 || half < 3 || kind === 'path') {
    // a wall pier (or a slim column under a footbridge)
    const across = kind === 'path' ? Math.min(0.35, half * 0.3) : Math.max(0.9, half - 0.5);
    const th = kind === 'path' ? 0.35 : 0.55;
    out.prism(x, y, along, [across, th * grow], [across, th], foot, under - (kind === 'path' ? 0 : 0.5), C.pier, 0.45);
    if (kind !== 'path') out.prism(x, y, along, [capHalf, 0.7], [capHalf, 0.7], under - 0.5, under, C.concrete);
    return;
  }
  const col = Math.min(3.2, 0.75 + h * 0.022);
  if (half >= 5.5) {
    // two columns under a wide deck, a cap beam across them
    const off = half - col - 0.8;
    const [nx, ny] = [-along[1], along[0]];
    for (const sg of [1, -1]) out.prism(x + nx * off * sg, y + ny * off * sg, along, [col * grow, col * grow], [col, col], foot, under - capH, C.pier, 0.4);
    out.prism(x, y, along, [capHalf, 1.1], [capHalf, 1.1], under - capH, under, C.concrete);
  } else {
    // one column with a hammerhead cap that widens to the deck
    const across = Math.min(half * 0.45, col * 1.3);
    out.prism(x, y, along, [across * grow, col * grow], [across, col], foot, under - capH, C.pier, 0.4);
    out.prism(x, y, along, [across, col], [capHalf, col], under - capH, under - capH * 0.35, C.concrete);
    out.prism(x, y, along, [capHalf, col], [capHalf, col], under - capH * 0.35, under, C.concrete);
  }
}

/** A portal's input: where the tunnel comes up to the ground. */
export interface PortalInput {
  /** the place at the ground where the tunnel starts, metres */
  at: XY;
  /** unit vector pointing into the tunnel */
  into: XY;
  width: number;
  kind: BridgeKind;
  /** the road's level at the portal (the foot of the cutting) */
  ground: number;
  /** the terrain 2 to 3 m behind the portal, across the opening (its highest): the headwall reaches up to it, at most HEAD_MAX_M over the lintel */
  behind?: number;
  /** the retaining walls of the cutting out of the portal, left and right of the way out */
  walls?: { left: readonly WallRun[]; right: readonly WallRun[] };
  pal?: Palette;
}

/** headroom of the opening and the height of the headwall over the ground (m) */
const OPENING: Record<BridgeKind, number> = { road: 4.8, path: 3, rail: 5.6 };
/** the headwall stands up to this far over the lintel (m) */
export const HEAD_MAX_M = 5;

/**
 * The structure at a tunnel mouth, seen from the cutting: the headwall (Stirnwand: a concrete face across the mouth, up to the hill behind it), the opening in it with
 * the dark bore, the retaining walls along the cutting, and a short lining going into the hill.
 *
 * The bore is NOT a hole in the terrain. The map's terrain is in the depth buffer and the map's stencil buffer holds its tile masks (which a custom layer can neither
 * clear nor restore), so the mouth is made of what lies in front of the terrain: the face stands at the portal, where the cutting's floor ends and the hill begins,
 * so every pixel of the opening shows the dark quad IN FRONT of the hill that rises behind the face. Its two rings (lining, deep dark) give the look of a recess.
 */
export function buildPortal(input: PortalInput): Pick<DeckMesh, 'pos' | 'col' | 'nor'> {
  const { at: [x, y], into, width, kind, ground } = input;
  const C = input.pal ?? DEFAULT_PALETTE;
  const open = OPENING[kind];
  const w = width / 2 + (kind === 'rail' ? 0.4 : 0.3);
  const out = new Soup();
  const [hx, hy] = into;
  const side: XY = [-hy, hx];
  const slab = 0.7;
  const lintelTop = ground + open + 1.4;
  const top = Math.min(lintelTop + HEAD_MAX_M, Math.max(lintelTop, (input.behind ?? lintelTop) + 0.4));
  const mid = (d: number, o = 0): XY => [x + hx * d + side[0] * o, y + hy * d + side[1] * o];
  const pillar = 1.1, wing = 2.4;
  // the headwall: a block left and right of the opening, and the lintel over it, all the way up to the hill behind
  for (const sgn of [1, -1]) {
    const c = mid(slab, sgn * (w + pillar / 2 + wing / 2));
    out.prism(c[0], c[1], into, [(pillar + wing) / 2, slab], [(pillar + wing) / 2, slab], ground - 0.6, top, C.fascia, 0.6);
  }
  const lintel = mid(slab);
  out.prism(lintel[0], lintel[1], into, [w, slab], [w, slab], ground + open, top, C.fascia);
  // the dark bore in the opening, on the face: a ring of lining, the deep dark inside it. The bore looks the same from every side of the cutting
  const face = (o: number, z: number) => [x + hx * 0.04 + side[0] * o, y + hy * 0.04 + side[1] * o, z];
  const lining: Rgb = [0.02, 0.02, 0.024];
  const ring = 0.45;
  const rect = (o0: number, o1: number, z0: number, z1: number, rgb: Rgb) => out.quad(face(o0, z0), face(o1, z0), face(o1, z1), face(o0, z1), rgb, [-hx, -hy, 0]);
  rect(-w, w, ground, ground + open, lining);
  rect(-w + ring, w - ring, ground + ring * 0.4, ground + open - ring, C.bore);
  // the lining going into the hill: walls and roof (where the terrain is above the opening it is hidden, where not, it is the tunnel's own sleeve)
  const len = 8;
  for (const sgn of [1, -1]) {
    const c = mid(slab * 2 + len / 2, sgn * (w + 0.25));
    out.prism(c[0], c[1], into, [0.25, len / 2], [0.25, len / 2], ground - 0.3, ground + open + 0.5, C.wall);
  }
  const roof = mid(slab * 2 + len / 2);
  out.prism(roof[0], roof[1], into, [w + 0.5, len / 2], [w + 0.5, len / 2], ground + open, ground + open + 0.5, C.wall);
  // the retaining walls of the cutting
  for (const [runs, sgn] of [[input.walls?.left, 1], [input.walls?.right, -1]] as const) for (const r of runs ?? []) retainingWall(out, r, sgn, C);
  return { pos: new Float32Array(out.pos), col: new Float32Array(out.col), nor: new Float32Array(out.nor) };
}

/** One stretch of a retaining wall as a sloped block: its face towards the road, its top, and its back; the foot sinks WALL_FOOT_M into the ground. */
const WALL_FOOT_M = 0.5;
function retainingWall(out: Soup, r: WallRun, side: 1 | -1, C: Palette) {
  const d = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]);
  if (d < 1e-6) return;
  // the unit vector away from the road, across the wall (the wall is on the `side` of the way out)
  const nx = -(r.b[1] - r.a[1]) / d * side, ny = (r.b[0] - r.a[0]) / d * side;
  const t = WALL_THICK_M;
  const a2: XY = [r.a[0] + nx * t, r.a[1] + ny * t], b2: XY = [r.b[0] + nx * t, r.b[1] + ny * t];
  const v = (p: XY, z: number) => [p[0], p[1], z];
  const [za, zb] = [r.za - WALL_FOOT_M, r.zb - WALL_FOOT_M];
  const [ta, tb] = [r.za + r.ha, r.zb + r.hb];
  const dark = [C.wall[0] * 0.75, C.wall[1] * 0.75, C.wall[2] * 0.75] as Rgb;
  out.quad(v(r.a, za), v(r.b, zb), v(r.b, tb), v(r.a, ta), [dark, dark, C.wall, C.wall], [-nx, -ny, 0]);
  out.quad(v(r.a, ta), v(r.b, tb), v(b2, tb), v(a2, ta), C.concrete, [0, 0, 1]);
  out.quad(v(a2, za), v(b2, zb), v(b2, tb), v(a2, ta), dark, [nx, ny, 0]);
}
