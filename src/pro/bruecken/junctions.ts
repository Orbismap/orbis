// Junction areas of the street network (after OSM2World's `NetworkCalculator`, plus rounded kerb corners): where roads meet, every road is cut back to
// where its edges meet its neighbours' and the middle is ONE surface with its own kerb, instead of slabs lying over each other.
//   1. nodes: places where three or more arms meet (or two that differ in width, or bend sharply), per level and height;
//   2. nodes too near for their cuts (a dual carriageway crossing another) become one junction;
//   3. each arm is cut where its edges meet its neighbours', a corner radius further out; the outline between two arms is a curve;
//   4. the surface takes the height of every arm at its mouth, and is level between them: one height per junction, no step.
// A junction whose outline comes out crossing itself is not built: its streets stay as they were.
// Pure functions in local metres (x east, y north, z up); no three.js, no map.
import earcut from 'earcut';
import type { Rgb, Soup, XY } from './deck';
import { KERB_W } from './roads';

/** a street as the junctions see it: its line, the top of its surface at every point, half its width */
export interface JunctionStreet { id: number; p: readonly XY[]; top: readonly number[]; half: number; level: number }

/** a stretch of a street (metres along it) the junction's surface replaces */
export type Cut = [number, number];

export interface Junction {
  level: number;
  /** the outline, anticlockwise, with the height at every point */
  ring: XY[];
  z: number[];
  /** per edge (from point i to the next): a kerb runs along it (a mouth, where a road goes on, has none) */
  kerb: boolean[];
  /** the colour of the kerb: taken from the widest arm */
  street: number;
  arms: number;
}

export interface Junctions { list: Junction[]; /** places where no outline came out right: the streets there are as they were */ skipped: XY[]; cuts: Map<number, Cut[]>; /** places on a mouth: a street cut there goes on into the junction */ at(x: number, y: number, level: number): number | undefined }

/** points of two streets are one node within this (m) and at about this height (m) */
const NODE_M = 0.5;
const NODE_Z_M = 0.6;
/** the radius of a kerb corner: at most this (m), and this share of the narrower road's half width */
const RADIUS_M = 4;
const RADIUS_SHARE = 1.2;
/** an arm's heading is read this far out (m) */
const HEAD_M = 8;
/** no arm is cut further back than this (m) */
const CUT_MAX_M = 25;
/** edges that meet at less than this (sine of the angle between the arms) give no corner */
const PARALLEL = 0.2;
/** two arms of a node within this heading (cosine) run on each other when they also stay this near (m) this far out (m) */
const SAME_WAY = Math.cos((4 * Math.PI) / 180);
const SAME_M = 0.7;
const SAME_AT_M = 5;
/** two arms alone make a junction from this bend (rad) or this difference of half widths (m) */
const BEND = (20 * Math.PI) / 180;
const WIDTH_STEP_M = 0.25;
/** a change of width is spread over this length per metre of half width */
const TAPER_PER_M = 3;
/** nodes are joined to one junction when the road between them is shorter than this (m), and the junction stays this small (m) */
const JOIN_M = 30;
const JOIN_SPAN_M = 45;
/** the outline and the surface are sampled at this step (m) */
const STEP_M = 4;
/** the kerb beside the asphalt lies this far below it, its edge reaches this far down (m): as the streets' (roads.ts) */
const KERB_DROP = 0.05;
const SKIRT = 0.35;

const sub = (a: XY, b: XY): XY => [a[0] - b[0], a[1] - b[1]];
const dist = (a: XY, b: XY) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const unit = (a: XY): XY => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };
const cross = (a: XY, b: XY) => a[0] * b[1] - a[1] * b[0];

interface Line { s: JunctionStreet; cum: number[]; /** the points that are nodes, in order */ stops: { i: number; node: number }[] }
interface Arm { line: Line; node: number; /** arc length of its node, and the way along the street */ s0: number; dir: 1 | -1; len: number; far: number | undefined; half: number; cut: number }

/** the place, heading and height of a street at an arc length */
function sample(line: Line, s: number): { p: XY; t: XY; z: number } {
  const { cum } = line, { p, top } = line.s;
  let i = 0;
  while (i < p.length - 2 && cum[i + 1]! < s) i++;
  const l = cum[i + 1]! - cum[i]! || 1;
  const u = Math.max(0, Math.min(1, (s - cum[i]!) / l));
  const a = p[i]!, b = p[i + 1]!;
  return { p: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u], t: unit(sub(b, a)), z: top[i]! + (top[i + 1]! - top[i]!) * u };
}

/** a place on an arm `d` metres out from its node, `side` metres to the left (heading outwards) */
function onArm(a: Arm, d: number, side = 0): { p: XY; t: XY; z: number } {
  const q = sample(a.line, a.s0 + a.dir * d);
  const t: XY = [q.t[0] * a.dir, q.t[1] * a.dir];
  return { p: [q.p[0] - t[1] * side, q.p[1] + t[0] * side], t, z: q.z };
}

/** the nodes: points of the streets that share a place (and a height), with the streets that pass or end there */
function nodesOf(lines: Line[]) {
  const nodes: { at: XY; z: number; level: number; hits: { line: number; i: number }[] }[] = [];
  const cells = new Map<string, number[]>();
  lines.forEach((l, li) => l.s.p.forEach((q, i) => {
    const z = l.s.top[i]!;
    const cx = Math.floor(q[0] / NODE_M), cy = Math.floor(q[1] / NODE_M);
    let found: number | undefined;
    for (let x = cx - 1; x <= cx + 1 && found === undefined; x++) for (let y = cy - 1; y <= cy + 1 && found === undefined; y++) {
      found = cells.get(`${x},${y}`)?.find((k) => nodes[k]!.level === l.s.level && dist(nodes[k]!.at, q) <= NODE_M && Math.abs(nodes[k]!.z - z) <= NODE_Z_M);
    }
    if (found === undefined) {
      found = nodes.length;
      nodes.push({ at: q, z, level: l.s.level, hits: [] });
      const key = `${cx},${cy}`;
      (cells.get(key) ?? cells.set(key, []).get(key)!).push(found);
    }
    const hits = nodes[found]!.hits;
    if (!hits.some((h) => h.line === li && Math.abs(h.i - i) <= 1)) hits.push({ line: li, i });
  }));
  return nodes;
}

/** is a place where these arms meet a junction: three and more always, two ends when the road changes there */
function matters(lines: Line[], hits: { line: number; i: number }[]): boolean {
  const arms: { half: number; t: XY }[] = [];
  for (const h of hits) {
    const s = lines[h.line]!.s;
    for (const j of [h.i - 1, h.i + 1]) if (j >= 0 && j < s.p.length) arms.push({ half: s.half, t: unit(sub(s.p[j]!, s.p[h.i]!)) });
  }
  // ways that lie on each other (mapped twice, or twice in the tiles) are one arm
  const distinct = arms.filter((a, i) => !arms.slice(0, i).some((b) => a.t[0] * b.t[0] + a.t[1] * b.t[1] > SAME_WAY));
  if (distinct.length >= 3) return true;
  if (distinct.length !== 2 || arms.length !== 2 || hits.length !== 2) return false;
  const [a, b] = arms as [typeof arms[number], typeof arms[number]];
  if (Math.abs(a.half - b.half) >= WIDTH_STEP_M) return true;
  return Math.acos(Math.max(-1, Math.min(1, -(a.t[0] * b.t[0] + a.t[1] * b.t[1])))) >= BEND;
}

interface Side { a: Arm; head: XY; o: XY }
interface Corner { /** where the two edges meet */ c: XY; sa: number; sb: number }

/** where the left edge of `a` meets the right edge of `b` (the next arm anticlockwise): none when they run nearly parallel or meet far away */
function cornerOf(a: Side, b: Side): Corner | null {
  const k = cross(a.head, b.head);
  if (Math.abs(k) < PARALLEL) return null;
  const pa: XY = [a.o[0] - a.head[1] * a.a.half, a.o[1] + a.head[0] * a.a.half];
  const pb: XY = [b.o[0] + b.head[1] * b.a.half, b.o[1] - b.head[0] * b.a.half];
  const d = sub(pb, pa);
  const sa = cross(d, b.head) / k, sb = cross(d, a.head) / k;
  const back = -3 * Math.max(a.a.half, b.a.half);
  if (sa < back || sb < back || sa > CUT_MAX_M || sb > CUT_MAX_M) return null;
  return { c: [pa[0] + a.head[0] * sa, pa[1] + a.head[1] * sa], sa, sb };
}

const radius = (a: Arm, b: Arm) => Math.min(RADIUS_M, RADIUS_SHARE * Math.min(a.half, b.half));

/** the arms of a group of nodes in order round it, and the cut of every one */
function layout(arms: Arm[], at: (node: number) => XY): Side[] {
  const nodes = [...new Set(arms.map((a) => a.node))];
  const mid = nodes.reduce<XY>((m, n) => [m[0] + at(n)[0] / nodes.length, m[1] + at(n)[1] / nodes.length], [0, 0]);
  const sides = arms.map((a) => {
    const o = onArm(a, 0).p;
    const far = onArm(a, Math.min(a.len, HEAD_M)).p;
    const out = onArm(a, Math.min(a.len, 12)).p;
    return { a, o, head: unit(sub(far, o)), angle: Math.atan2(out[1] - mid[1], out[0] - mid[0]) };
  }).sort((x, y) => x.angle - y.angle);
  for (const s of sides) s.a.cut = 0.5;
  sides.forEach((s, i) => {
    const n = sides[(i + 1) % sides.length]!;
    if (n === s) return;
    const c = cornerOf(s, n);
    if (c) {
      const r = radius(s.a, n.a);
      s.a.cut = Math.max(s.a.cut, c.sa + r);
      n.a.cut = Math.max(n.a.cut, c.sb + r);
    }
  });
  if (sides.length === 2) {
    const [x, y] = sides as [typeof sides[number], typeof sides[number]];
    const taper = 1 + TAPER_PER_M * Math.abs(x.a.half - y.a.half);
    x.a.cut = Math.max(x.a.cut, taper);
    y.a.cut = Math.max(y.a.cut, taper);
  }
  // an arm gives no more than its road: half of it where another junction waits at its other end
  for (const s of sides) s.a.cut = Math.min(s.a.cut, CUT_MAX_M, s.a.far === undefined ? s.a.len : s.a.len / 2);
  return sides;
}

function selfCrossing(ring: readonly XY[]): boolean {
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i]!, b = ring[(i + 1) % n]!;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = ring[j]!, d = ring[(j + 1) % n]!;
      const k1 = cross(sub(b, a), sub(c, a)), k2 = cross(sub(b, a), sub(d, a));
      const k3 = cross(sub(d, c), sub(a, c)), k4 = cross(sub(d, c), sub(b, c));
      if (k1 * k2 < -1e-9 && k3 * k4 < -1e-9) return true;
    }
  }
  return false;
}

interface Outline { ring: XY[]; z: number[]; kerb: boolean[] }

/** the outline: round the junction, arm by arm: its mouth (a straight cut across, no kerb), then the kerb to the next arm */
function outline(sides: Side[]): Outline | null {
  const ring: XY[] = [], z: number[] = [], kerb: boolean[] = [];
  const add = (p: XY, h: number, k: boolean) => {
    const last = ring[ring.length - 1];
    if (last && dist(last, p) < 0.05) { kerb[kerb.length - 1] = k; return; }
    ring.push(p); z.push(h); kerb.push(k);
  };
  sides.forEach((s, i) => {
    const n = sides[(i + 1) % sides.length]!;
    const A = s.a, B = n.a;
    const mouthR = onArm(A, A.cut, -A.half), mouthL = onArm(A, A.cut, A.half), next = onArm(B, B.cut, -B.half);
    add(mouthR.p, mouthR.z, false);
    add(mouthL.p, mouthL.z, true);
    // the kerb from this arm's left edge to the next one's right edge
    const path: XY[] = [mouthL.p];
    const c = cornerOf(s, n);
    if (c) {
      const r = radius(A, B);
      const da = Math.max(0, Math.min(A.cut, c.sa + r)), db = Math.max(0, Math.min(B.cut, c.sb + r));
      for (let d = A.cut - STEP_M; d > da + 0.5; d -= STEP_M) path.push(onArm(A, d, A.half).p);
      const from = onArm(A, da, A.half).p, to = onArm(B, db, -B.half).p;
      path.push(from);
      for (let k = 1; k < 6; k++) {
        const t = k / 6, u = 1 - t;
        path.push([u * u * from[0] + 2 * u * t * c.c[0] + t * t * to[0], u * u * from[1] + 2 * u * t * c.c[1] + t * t * to[1]]);
      }
      path.push(to);
      for (let d = db + STEP_M; d < B.cut - 0.5; d += STEP_M) path.push(onArm(B, d, -B.half).p);
    } else if (Math.abs(A.half - B.half) < WIDTH_STEP_M) {
      // the road goes straight on: along its edges, round the node
      for (let d = A.cut - STEP_M; d > 0.5; d -= STEP_M) path.push(onArm(A, d, A.half).p);
      const a0 = onArm(A, 0, A.half).p, b0 = onArm(B, 0, -B.half).p;
      path.push([(a0[0] + b0[0]) / 2, (a0[1] + b0[1]) / 2]);
      for (let d = STEP_M; d < B.cut - 0.5; d += STEP_M) path.push(onArm(B, d, -B.half).p);
    }
    path.push(next.p);
    const cum = [0];
    for (let k = 1; k < path.length; k++) cum.push(cum[k - 1]! + dist(path[k - 1]!, path[k]!));
    const total = cum[cum.length - 1]! || 1;
    for (let k = 1; k < path.length - 1; k++) add(path[k]!, mouthL.z + ((next.z - mouthL.z) * cum[k]!) / total, true);
  });
  if (ring.length > 3 && dist(ring[0]!, ring[ring.length - 1]!) < 0.05) { ring.pop(); z.pop(); kerb.pop(); }
  if (ring.length < 3 || selfCrossing(ring)) return null;
  return { ring, z, kerb };
}

/** where the junctions are, their outlines, and what of the streets they replace */
export function findJunctions(streets: readonly JunctionStreet[]): Junctions {
  const lines: Line[] = streets.filter((s) => s.p.length >= 2).map((s) => {
    const cum = [0];
    for (let i = 1; i < s.p.length; i++) cum.push(cum[i - 1]! + dist(s.p[i - 1]!, s.p[i]!));
    return { s, cum, stops: [] };
  });
  const all = nodesOf(lines).filter((n) => matters(lines, n.hits));
  all.forEach((n, k) => { for (const h of n.hits) lines[h.line]!.stops.push({ i: h.i, node: k }); });
  for (const l of lines) l.stops.sort((a, b) => a.i - b.i);

  const armsOf: Arm[][] = all.map(() => []);
  for (const line of lines) {
    const total = line.cum[line.cum.length - 1]!;
    line.stops.forEach((stop, k) => {
      const s0 = line.cum[stop.i]!;
      for (const dir of [-1, 1] as const) {
        const other = line.stops[k + dir];
        const len = other ? Math.abs(line.cum[other.i]! - s0) : dir > 0 ? total - s0 : s0;
        if (len < 0.05) continue;
        armsOf[stop.node]!.push({ line, node: stop.node, s0, dir, len, far: other?.node, half: line.s.half, cut: 0 });
      }
    });
  }

  // of two arms that run on each other only the wider one shapes the junction; the other is cut with it
  const doubles = new Map<Arm, Arm[]>();
  armsOf.forEach((list, n) => {
    const kept: Arm[] = [];
    for (const a of [...list].sort((x, y) => y.half - x.half || y.len - x.len)) {
      const d = Math.min(SAME_AT_M, a.len);
      const on = kept.find((k) => dist(onArm(a, d).p, onArm(k, Math.min(d, k.len)).p) < SAME_M);
      if (on) (doubles.get(on) ?? doubles.set(on, []).get(on)!).push(a);
      else kept.push(a);
    }
    armsOf[n] = list.filter((a) => kept.includes(a));
  });

  // nodes become one junction while their cuts would meet on the road between them
  const parent = all.map((_, k) => k);
  const find = (k: number): number => { while (parent[k] !== k) { parent[k] = parent[parent[k]!]!; k = parent[k]!; } return k; };
  const at = (n: number) => all[n]!.at;
  const groups = new Map<number, number[]>(all.map((_, k) => [k, [k]]));
  const join = (a: number, b: number) => {
    const [ra, rb] = [find(a), find(b)];
    parent[ra] = rb;
    groups.get(rb)!.push(...groups.get(ra)!);
    groups.delete(ra);
  };
  const members = () => [...groups.values()];
  const external = (group: number[]) => group.flatMap((n) => armsOf[n]!).filter((a) => a.far === undefined || find(a.far) !== find(a.node) || a.len > JOIN_M);
  for (let round = 0; round < 3; round++) {
    // what every node needs on its own (or as the group it already is in)
    const need = new Map<Arm, number>();
    for (const g of members()) for (const s of layout(external(g).map((a) => ({ ...a, far: undefined })), at)) {
      const own = armsOf[s.a.node]!.find((a) => a.line === s.a.line && a.dir === s.a.dir && a.s0 === s.a.s0)!;
      need.set(own, s.a.cut);
    }
    let joined = false;
    for (const [arm, cut] of need) {
      if (arm.far === undefined || arm.len > JOIN_M || find(arm.far) === find(arm.node)) continue;
      const back = armsOf[arm.far]!.find((a) => a.line === arm.line && a.dir === -arm.dir && a.far === arm.node);
      if (!back || cut + (need.get(back) ?? 0) < arm.len - 1) continue;
      const group = [...groups.get(find(arm.node))!, ...groups.get(find(arm.far))!];
      if (group.some((x) => group.some((y) => dist(at(x), at(y)) > JOIN_SPAN_M))) continue;
      join(arm.node, arm.far);
      joined = true;
    }
    if (!joined) break;
  }

  const list: Junction[] = [];
  const skipped: XY[] = [];
  const cuts = new Map<number, Cut[]>();
  const cut = (id: number, a: number, b: number) => { (cuts.get(id) ?? cuts.set(id, []).get(id)!).push([Math.min(a, b), Math.max(a, b)]); };
  for (const g of members()) {
    const arms = external(g);
    if (arms.length < 2) continue;
    const sides = layout(arms, at);
    const o = outline(sides);
    if (!o) { skipped.push(at(g[0]!)); continue; }
    const widest = arms.reduce((a, b) => (b.half > a.half ? b : a));
    list.push({ level: all[g[0]!]!.level, ...o, street: widest.line.s.id, arms: arms.length });
    for (const a of arms) {
      cut(a.line.s.id, a.s0, a.s0 + a.dir * a.cut);
      for (const o of doubles.get(a) ?? []) cut(o.line.s.id, o.s0, o.s0 + o.dir * Math.min(a.cut, o.len));
    }
    // the roads inside the junction are all surface
    for (const n of g) for (const a of armsOf[n]!) if (a.dir > 0 && !arms.includes(a)) cut(a.line.s.id, a.s0, a.s0 + a.len);
  }
  return { list, skipped, cuts, at: indexOf(list) };
}

/** the height of the junction surface at a place, if one of the level lies there */
function indexOf(list: readonly Junction[]): Junctions['at'] {
  const CELL = 24;
  const cells = new Map<string, { j: Junction; tris: number[] }[]>();
  for (const j of list) {
    const e = { j, tris: earcut(j.ring.flat()) };
    const xs = j.ring.map((q) => q[0]), ys = j.ring.map((q) => q[1]);
    for (let x = Math.floor(Math.min(...xs) / CELL); x <= Math.floor(Math.max(...xs) / CELL); x++)
      for (let y = Math.floor(Math.min(...ys) / CELL); y <= Math.floor(Math.max(...ys) / CELL); y++) (cells.get(`${x},${y}`) ?? cells.set(`${x},${y}`, []).get(`${x},${y}`)!).push(e);
  }
  return (x, y, level) => {
    for (const { j, tris } of cells.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) ?? []) {
      if (j.level !== level) continue;
      for (let k = 0; k < tris.length; k += 3) {
        const [ia, ib, ic] = [tris[k]!, tris[k + 1]!, tris[k + 2]!];
        const a = j.ring[ia]!, b = j.ring[ib]!, c = j.ring[ic]!;
        const d = cross(sub(b, a), sub(c, a));
        if (Math.abs(d) < 1e-9) continue;
        const u = cross([x - a[0], y - a[1]], sub(c, a)) / d, v = cross(sub(b, a), [x - a[0], y - a[1]]) / d;
        if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) return j.z[ia]! * (1 - u - v) + j.z[ib]! * u + j.z[ic]! * v;
      }
    }
    return undefined;
  };
}

/** The surface of a junction, its kerb and the edge into the ground. */
export function buildJunction(out: Soup, j: Junction, ground: (x: number, y: number) => number, surface: Rgb, kerbRgb: Rgb): void {
  const { ring, z, kerb } = j;
  const n = ring.length;
  const tris = earcut(ring.flat());
  // every triangle cut into the same number of parts along each side: the cuts of neighbours fall on the same places
  let longest = 0;
  for (let k = 0; k < tris.length; k += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) longest = Math.max(longest, dist(ring[tris[k + a!]!]!, ring[tris[k + b!]!]!));
  // parts only where the terrain would come through a flat triangle
  const pokes = (k: number) => [[1, 1, 0], [0, 1, 1], [1, 0, 1], [2 / 3, 2 / 3, 2 / 3]].some((w) => {
    const [x, y, h] = [0, 1, 2].map((d) => w.reduce((sum, v, i) => sum + (v / 2) * (d < 2 ? ring[tris[k + i]!]![d]! : z[tris[k + i]!]!), 0)) as [number, number, number];
    return ground(x, y) > h - 0.02;
  });
  const rough = Array.from({ length: tris.length / 3 }, (_, t) => t * 3).some(pokes);
  const parts = rough ? Math.max(1, Math.min(8, Math.ceil(longest / (2 * STEP_M)))) : 1;
  for (let k = 0; k < tris.length; k += 3) {
    const c = [tris[k]!, tris[k + 1]!, tris[k + 2]!] as const;
    const point = (i: number, h: number) => {
      const w = [(parts - i - h) / parts, i / parts, h / parts];
      const x = ring[c[0]]![0] * w[0]! + ring[c[1]]![0] * w[1]! + ring[c[2]]![0] * w[2]!;
      const y = ring[c[0]]![1] * w[0]! + ring[c[1]]![1] * w[1]! + ring[c[2]]![1] * w[2]!;
      let zz = z[c[0]]! * w[0]! + z[c[1]]! * w[1]! + z[c[2]]! * w[2]!;
      // inside, the terrain is not to poke through (on the outline the heights are the arms', as they are)
      const on = [0, 1, 2].filter((v) => w[v]! > 1e-9);
      const edge = on.length === 1 || (on.length === 2 && [1, n - 1].includes(Math.abs(c[on[0]!]! - c[on[1]!]!)));
      if (!edge) zz = Math.max(zz, ground(x, y) + 0.08);
      return [x, y, zz];
    };
    for (let i = 0; i < parts; i++) for (let h = 0; h < parts - i; h++) {
      out.tri(point(i, h), point(i + 1, h), point(i, h + 1), surface, [0, 0, 1]);
      if (i + h < parts - 1) out.tri(point(i + 1, h), point(i + 1, h + 1), point(i, h + 1), surface, [0, 0, 1]);
    }
  }
  // the outward direction at every point of the outline (anticlockwise: right of the way round), joined at the corners
  const normal = (i: number): XY => { const t = unit(sub(ring[(i + 1) % n]!, ring[i]!)); return [t[1], -t[0]]; };
  const out2 = (i: number, edge: number): XY => {
    const other = i === edge ? (edge + n - 1) % n : (edge + 1) % n;
    const a = normal(edge);
    if (!kerb[other]) return a;
    const b = normal(other);
    const m = unit([a[0] + b[0], a[1] + b[1]]);
    const k = Math.min(1.6, 1 / Math.max(0.3, m[0] * a[0] + m[1] * a[1]));
    return [m[0] * k, m[1] * k];
  };
  const side: Rgb = [kerbRgb[0] * 0.8, kerbRgb[1] * 0.8, kerbRgb[2] * 0.8];
  for (let e = 0; e < n; e++) {
    if (!kerb[e]) continue;
    const f = (e + 1) % n;
    const [a, b] = [ring[e]!, ring[f]!];
    const [oa, ob] = [out2(e, e), out2(f, e)];
    const [ka, kb] = [z[e]! - KERB_DROP, z[f]! - KERB_DROP];
    const a2: XY = [a[0] + oa[0] * KERB_W, a[1] + oa[1] * KERB_W], b2: XY = [b[0] + ob[0] * KERB_W, b[1] + ob[1] * KERB_W];
    out.quad([a[0], a[1], ka], [a2[0], a2[1], ka], [b2[0], b2[1], kb], [b[0], b[1], kb], kerbRgb, [0, 0, 1]);
    const nn = normal(e);
    out.quad([a2[0], a2[1], ka], [b2[0], b2[1], kb], [b2[0], b2[1], Math.min(ground(b2[0], b2[1]), kb) - SKIRT], [a2[0], a2[1], Math.min(ground(a2[0], a2[1]), ka) - SKIRT], side, [nn[0], nn[1], 0]);
  }
}

/** The stretches of a street (arc lengths `from`..`to`) the junctions leave, each with the indices and weights to take any value of its points from. */
export function leftOf(p: readonly XY[], cuts: readonly Cut[]): { p: XY[]; from: { i: number; u: number }[]; cutStart: boolean; cutEnd: boolean }[] {
  const cum = [0];
  for (let i = 1; i < p.length; i++) cum.push(cum[i - 1]! + dist(p[i - 1]!, p[i]!));
  const total = cum[cum.length - 1]!;
  const sorted = [...cuts].sort((a, b) => a[0] - b[0]);
  const keep: [number, number][] = [];
  let at = 0;
  for (const [a, b] of sorted) { if (a > at + 0.05) keep.push([at, a]); at = Math.max(at, b); }
  if (total > at + 0.05) keep.push([at, total]);
  const where = (s: number) => {
    let i = 0;
    while (i < p.length - 2 && cum[i + 1]! < s) i++;
    return { i, u: Math.max(0, Math.min(1, (s - cum[i]!) / ((cum[i + 1]! - cum[i]!) || 1))) };
  };
  return keep.map(([a, b]) => {
    const from = [where(a), ...p.map((_, i) => i).filter((i) => cum[i]! > a + 0.05 && cum[i]! < b - 0.05).map((i) => ({ i, u: 0 })), where(b)];
    return { p: from.map(({ i, u }): XY => (u === 0 ? p[i]! : [p[i]![0] + (p[i + 1]![0] - p[i]![0]) * u, p[i]![1] + (p[i + 1]![1] - p[i]![1]) * u])), from, cutStart: a > 0, cutEnd: b < total };
  });
}
