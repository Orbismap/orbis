// The shapes a build asks of the terrain (`ext/types.ts`): road beds along the ramps up to the bridges, level pads at the ends of bridges, the
// cutting before a tunnel portal, level landings at the ends of steps. Pure: numbers in, plain data out (no three.js, no map). A build works in the metres
// around its own origin; every thing (a group of bridges, a tunnel, a flight of steps) keeps its shapes in metres around an anchor of its own, rounded to a
// centimetre, so that its shapes (and their hash) are the same whatever origin the build had.
import type { ShapeGroup, TerrainShape } from '../../ext/types';

/** metres per degree of latitude, as scene.ts has it */
const SHAPE_M_PER_DEG = 111_200;
import type { XY } from './deck';
import { steadyGround } from './profile';
import { PHASES, phaseBy, reachBox } from './shape-eval';

/** the terrain is shaped a little beyond a road's edge, and a pad is as long as this (m) */
/**
 * The terrain is raised to this far under the surface of a ramp (m), at the end of a deck (the pad) to PAD_DROP_M: the surface the stage builds lies over the drawn terrain, not in it
 * (a street lies ROAD_TOP over the ground). A bed raises the terrain to the highest point of the ramp within its half width, which is up to the ramp's grade times that
 * (6 % of 4 m: 0.25 m) over the surface where the ramp climbs, and the street lies ROAD_TOP over the terrain: the bed is that much lower than the surface.
 */
export const BED_DROP_M = 0.45;
export const PAD_DROP_M = 0.12;
/** a pad at the end of a deck with a ramp beyond it: the ramp falls under the pad's level over its length (6 % of 6 m: 0.36 m), and the street lies ROAD_TOP over the terrain */
export const PAD_RAMP_DROP_M = 0.5;
export const BED_EDGE_M = 0.6;
export const PAD_EDGE_M = 1;
export const PAD_LEN_M = 6;
export const PAD_BLEND_M = 14;
export const STAIRS_LEN_M = 3;
export const STAIRS_BLEND_M = 5;
/** a cutting runs this far out of a portal (m), in steps of CUT_STEP_M; the road holds its level for CUT_FLAT_M, then climbs no steeper than CUT_GRADE */
export const CUT_LEN_M = 60;
export const CUT_STEP_M = 6;
export const CUT_FLAT_M = 12;
export const CUT_GRADE = 0.06;
export const CUT_EDGE_M = 0.5;
/** the terrain under a deck is lowered to the bridge-free ground this far beyond its edge (m) */
export const DIG_EDGE_M = 1;

/** FNV-1a, twice with different starts: 64 bits as 16 hex digits */
export function hash64(s: string): string {
  let a = 2166136261, b = 0x9747b28c;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b ^ c, 2246822519); b ^= b >>> 13; }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

const cm = (v: number) => Math.round(v * 100) / 100;

/** The shapes of one thing, collected in the metres of a build's origin and stored in those of the thing's anchor. */
export class UnitBuilder {
  readonly shapes: TerrainShape[] = [];
  private readonly kxO: number;
  private readonly kxA: number;
  constructor(readonly id: string, readonly anchor: [number, number], private origin: readonly [number, number]) {
    this.kxO = SHAPE_M_PER_DEG * Math.cos((origin[1] * Math.PI) / 180);
    this.kxA = SHAPE_M_PER_DEG * Math.cos((anchor[1] * Math.PI) / 180);
  }

  /** a place of the build's frame in the anchor's frame, to a centimetre */
  private to(p: XY): XY {
    const lng = this.origin[0] + p[0] / this.kxO, lat = this.origin[1] + p[1] / SHAPE_M_PER_DEG;
    return [cm((lng - this.anchor[0]) * this.kxA), cm((lat - this.anchor[1]) * SHAPE_M_PER_DEG)];
  }
  /** a place of the build's frame in the anchor's frame (public: for `ShapeSink.raised`) */
  at(p: XY): XY { return this.to(p); }
  private boxOf: { n: number; box: [number, number, number, number] | null } = { n: -1, box: null };
  /** the place the shapes of this unit can raise the terrain at, in its anchor's metres */
  reach(): [number, number, number, number] | null {
    if (this.boxOf.n !== this.shapes.length) this.boxOf = { n: this.shapes.length, box: reachBox(this.shapes) };
    return this.boxOf.box;
  }
  /** a direction (unit vector) of the build's frame in the anchor's frame: the two frames differ by a scale of x only, a hundredth of a percent apart */
  private dir(d: XY): XY {
    const s = this.kxA / this.kxO;
    const x = d[0] * s, y = d[1], l = Math.hypot(x, y) || 1;
    return [Math.round((x / l) * 1e4) / 1e4, Math.round((y / l) * 1e4) / 1e4];
  }

  /** the terrain is raised to a road along `p` (heights `z` of its surface), `half` the half width of the road */
  bed(p: readonly XY[], z: readonly number[], half: number, ground: readonly number[]) {
    if (p.length < 2) return;
    this.shapes.push({ kind: 'bed', line: p.flatMap((q) => this.to(q)), z: z.map((v) => cm(v - BED_DROP_M)), half: cm(half + BED_EDGE_M), g: ground.map(cm) });
  }
  /** a level pad at the end of a bridge deck at `at`, the deck's top `z` there; `out` points away from the deck */
  pad(at: XY, out: XY, z: number, half: number, ground: number, drop = PAD_DROP_M) {
    const [x, y] = this.to(at), [dx, dy] = this.dir(out);
    this.shapes.push({ kind: 'pad', x, y, dx, dy, z: cm(z - drop), half: cm(half + PAD_EDGE_M), len: PAD_LEN_M, blend: PAD_BLEND_M, g: cm(ground) });
  }
  /** a level landing at the end of a flight of steps at `at`, the path's surface `z` there; `out` points away from the steps */
  landing(at: XY, out: XY, z: number, half: number, ground: number) {
    const [x, y] = this.to(at), [dx, dy] = this.dir(out);
    this.shapes.push({ kind: 'stairs', x, y, dx, dy, z: cm(z), half: cm(half + PAD_EDGE_M), len: STAIRS_LEN_M, blend: STAIRS_BLEND_M, g: cm(ground) });
  }
  /** the terrain under a deck along `p` is lowered (only down) to `z`, the ground without the bridge, across `half` and a little more */
  dig(p: readonly XY[], z: readonly number[], half: number, late = false) {
    if (p.length < 2) return;
    this.shapes.push({ kind: 'dig', line: p.flatMap((q) => this.to(q)), z: z.map(cm), half: cm(half + DIG_EDGE_M), ...(late ? { late } : {}) });
  }
  /** the cutting before a portal: `p` leads out of the portal, `z` the road's level along it */
  cut(p: readonly XY[], z: readonly number[], half: number) {
    if (p.length < 2) return;
    this.shapes.push({ kind: 'cut', line: p.flatMap((q) => this.to(q)), z: z.map(cm), half: cm(half + CUT_EDGE_M) });
  }

  /** the group, or null where there is nothing */
  build(): ShapeGroup | null {
    if (!this.shapes.length) return null;
    // the box of everything the shapes can change: each shape's places and its reach, in degrees
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const grow = (x: number, y: number, r: number) => { x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r); x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r); };
    for (const s of this.shapes) {
      if ('line' in s) for (let i = 0; i < s.line.length; i += 2) grow(s.line[i]!, s.line[i + 1]!, s.half + (s.kind === 'bed' ? 12 : 30));
      else grow(s.x + s.dx * s.len * 0.5, s.y + s.dy * s.len * 0.5, s.len + s.half + s.blend + 1);
    }
    const kx = this.kxA;
    const box: [number, number, number, number] = [this.anchor[0] + x0 / kx, this.anchor[1] + y0 / SHAPE_M_PER_DEG, this.anchor[0] + x1 / kx, this.anchor[1] + y1 / SHAPE_M_PER_DEG];
    return { id: this.id, sig: hash64(JSON.stringify(this.shapes)), anchor: this.anchor, shapes: this.shapes, box };
  }
}

/** The units of a build, by id (a group of bridges has its ramps and pads in one). */
export class ShapeSink {
  private units = new Map<string, UnitBuilder>();
  constructor(readonly origin: readonly [number, number]) {}
  unit(id: string, anchor: readonly [number, number]): UnitBuilder {
    let u = this.units.get(id);
    if (!u) this.units.set(id, (u = new UnitBuilder(id, [anchor[0], anchor[1]], this.origin)));
    return u;
  }
  /**
   * The height raw ground `h` at a place of the build's frame is DRAWN at, once the shapes collected so far have changed it (digs, beds, pads, cuttings, in the map's
   * order, the units by id): the terrain a street lies on. The units' boxes are worked out once per count of their shapes; a place no unit reaches is answered at once.
   */
  drawn(x: number, y: number, h: number, phases: readonly (typeof PHASES)[number][] = PHASES): number {
    const near: { u: UnitBuilder; q: XY }[] = [];
    for (const u of this.units.values()) {
      const box = u.reach();
      if (!box) continue;
      const q = u.at([x, y]);
      if (q[0] >= box[0] && q[0] <= box[2] && q[1] >= box[1] && q[1] <= box[3]) near.push({ u, q });
    }
    if (!near.length) return h;
    near.sort((a, b) => (a.u.id < b.u.id ? -1 : a.u.id > b.u.id ? 1 : 0));
    for (const phase of phases) for (const { u, q } of near) h = phaseBy(phase, u.shapes, q[0], q[1], h);
    return h;
  }
  /** the groups in the order of their ids */
  finish(): ShapeGroup[] {
    return [...this.units.values()].map((u) => u.build()).filter((g): g is ShapeGroup => !!g).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
}

/**
 * The road a tunnel comes out onto, from its portal outward (`p` at the portal, `out` the unit vector away from the tunnel): where the road's level is, and the points
 * of a cutting to it. The level at the portal is the lowest of the ground 6 to 18 m out (the road there is open, on grade; the ground at the portal itself is the hill
 * the tunnel goes into), it holds for CUT_FLAT_M and then climbs no steeper than CUT_GRADE, or follows the ground where that is lower.
 */
export function portalCut(p: XY, out: XY, ground: (x: number, y: number) => number): { line: XY[]; z: number[]; level: number } {
  const n = Math.round(CUT_LEN_M / CUT_STEP_M);
  const line: XY[] = [], s: number[] = [];
  for (let k = 0; k <= n; k++) { s.push(k * CUT_STEP_M); line.push([p[0] + out[0] * s[k]!, p[1] + out[1] * s[k]!]); }
  const g = steadyGround(line.map(([x, y]) => ground(x, y)), s);
  const level = Math.min(g[1]!, g[2]!, g[3]!);
  const z = s.map((d, k) => (d <= CUT_FLAT_M ? level : Math.min(g[k]!, level + CUT_GRADE * (d - CUT_FLAT_M))));
  return { line, z, level };
}

/** a way runs in a cutting when it is this near its middle, beyond the half width of the tunnel (m), and heads about its way (cosine) */
const IN_CUT_M = 0.5;
const IN_CUT_HEADING = 0.85;

/**
 * The height of the road in a cutting at (x, y), for a way heading (tx, ty) there; nothing for a way that is not in it (one that passes beside the cutting or over
 * the mouth stays up). `into` points into the tunnel, `z` are the cutting's heights from the portal out, `half` is half the tunnel's width.
 */
export function cutLevelAt(c: { at: XY; into: XY; z: readonly number[]; half: number }, x: number, y: number, tx: number, ty: number): number | undefined {
  const dx = x - c.at[0], dy = y - c.at[1];
  const d = -(dx * c.into[0] + dy * c.into[1]);
  if (d < -CUT_STEP_M / 2 || d > CUT_LEN_M || Math.abs(dx * c.into[1] - dy * c.into[0]) > c.half + IN_CUT_M) return undefined;
  if (Math.abs(tx * c.into[0] + ty * c.into[1]) < IN_CUT_HEADING * (Math.hypot(tx, ty) || 1)) return undefined;
  return cutHeight(c.z, d);
}

/** the floor of a cutting `d` metres out of its portal; `z` are its heights every CUT_STEP_M */
export function cutHeight(z: readonly number[], d: number): number {
  const k = Math.max(0, d) / CUT_STEP_M, i = Math.min(z.length - 2, Math.floor(k));
  return z[i]! + (z[i + 1]! - z[i]!) * Math.min(1, k - i);
}
