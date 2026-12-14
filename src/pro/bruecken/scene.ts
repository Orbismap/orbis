// The streets in 3D as one system, built as a whole: the volumes of the bridges (decks' slab, piers; profile.ts gives their heights), the walls of the
// ramps up to them, ALL road surfaces as 2.5D slabs with their markings (ground, ramp, deck, footway: one network, `roads.ts`), the steps and the tunnel portals, and for MapLibre the lines of
// the decks with their height profile (`lines.ts`: the map's twins of the surfaces step aside while the stage has the streets; labels stay). Pure: lines in, typed arrays out, no three.js and no map, so that it runs in a worker
// (`scene.worker.ts`) and the map keeps its frame rate while a big city is built.
//
// The steps of a build: the bridges solved group by group (see `solveBridges`): the lines rounded and sampled, the ground read steadily under
// them; the heights solved for every run of pieces that hang together (lowest layers first, so a deck over another clears it); decks side by
// side (one way per direction) joined into one; piers placed (in line across joined decks, clear of the roads and rivers under them); then the
// ramps worked out (the street on a ramp or a deck is built whole, its top is the lift's); then the meshes.
import type { BridgeSample, DeckLine, DeckLines, RoadNetSample } from '../../ext/types';
import { buildDeck, buildPortal, densify, MERGE_GAP_M, sideNormals, Soup, STEP_M, THICKNESS, type DeckMesh, type Palette, type Rgb, type XY } from './deck';
import { tilesOfBox, type TileXY } from './ground';
import { bridgeGroups, type Group } from './groups';
import { easeCurves, roundLine, solveProfiles, steadyGround, type ProfilePiece } from './profile';
import type { ShapeGroup } from '../../ext/types';
import { cutLevelAt, DIG_EDGE_M, hash64, PAD_RAMP_DROP_M, portalCut, ShapeSink, STAIRS_BLEND_M, STAIRS_LEN_M, type UnitBuilder } from './shapes';
import { deckLines, tunnelLine, type Tail } from './lines';
import { buildApron, type Way } from './aprons';
import { AreaSheet } from './areas';
import { buildFork, buildJunction, findJunctions, leftOf } from './junctions';
import { buildArrow, buildDashes, buildSteps, buildStreet, buildZebra, KERB_W, kerbNear, LiftIndex, PATH_TOP, ROAD_TOP, streetLine, SurfaceIndex, type Lift } from './roads';
import { buildForm } from './forms';
import type { SceneDebug } from './debug';
import { shapeStreets } from './streetbeds';
import { evenOut, levelGround } from './levelground';
import { buildCutWalls } from './cutwalls';
import { endsFromRoad, groundWithoutBridge } from './freeground';
import { tunnelProfile, type PortalLevel } from './tunnels';

export const M_PER_DEG = 111_200;
/** decks side by side are joined where their heights differ by less than this (m) */
const JOIN_STEP_M = 1.5;
/** a footway beside a road is joined to it over a gap up to this (m) */
const SIDEWALK_GAP_M = 16;
/** the terrain under a deck is dug out where the model holds a ridge at least this high (m) */
const DIG_MIN_M = 0.5;
/** how steep the ramp on the road beyond a raised end comes down (rise per metre) */
const RAMP_GRADE = 0.06;
/** a link between two decks runs straight where that stays this close over the ground (m) */
const LINK_STRAIGHT_M = 3;
/** a ramp is built where the end of the deck stands this high over the street (m): even a step of a few centimetres is ramped over, the street meets the deck */
const RAMP_FROM_M = 0.04;

/** what a build is made of: the bridges, the streets (or none), the place all is measured from, the colours */
export interface SceneInput { items: readonly BridgeSample[]; net: RoadNetSample | null; origin: [number, number]; pal: Palette; /** build the forms of the bridges (arches, trusses, pylons and cables, `forms.ts`): from map zoom 15.5 on; absent: no */ forms?: boolean }
/** a mesh as it goes to the GPU: colours at half their value in 16 bits, normals in 8, the ground under every point */
export interface SceneMesh { pos: Float32Array; col: Uint16Array; nor: Int8Array; gnd: Float32Array }
export interface SceneStats { forms: number; piers: number; ramps: number; streets: number; junctions: number; aprons: number; lines: number; stairs: number; msBridges: number; msStreets: number; msAssemble: number; msTotal: number }
/** what casts shadows (decks, piers, ramp walls, portals) and the streets with the steps (they lie on the ground and cast none); `lines`: what the map draws on the decks */
export interface Scene { structures: SceneMesh; streets: SceneMesh; lines: DeckLines; stats: SceneStats; /** what the terrain is shaped by: the ramps' beds, the pads at the bridge ends, the tunnel cuts, the landings of steps (`shapes.ts`) */ shapes: ShapeGroup[]; /** only when the net asks for it */ debug?: SceneDebug }

/** local metres around an origin (x east, y north) */
export function localFrame(origin: readonly [number, number]) {
  const [lng0, lat0] = origin;
  const kx = M_PER_DEG * Math.cos((lat0 * Math.PI) / 180);
  return {
    kx,
    toLocal: (p: readonly [number, number]): XY => [(p[0] - lng0) * kx, (p[1] - lat0) * M_PER_DEG],
    fromLocal: (p: XY): [number, number] => [lng0 + p[0] / kx, lat0 + p[1] / M_PER_DEG],
  };
}

/** the elevation tiles a build stands on */
export function sceneTiles(input: Pick<SceneInput, 'items' | 'net'>): TileXY[] {
  const tiles = new Map<string, TileXY>();
  const cover = (pts: readonly (readonly [number, number])[]) => {
    if (!pts.length) return;
    const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of pts) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
    for (const t of tilesOfBox(box)) tiles.set(`${t[0]}/${t[1]}`, t);
  };
  for (const b of input.items) cover([...b.line, ...(b.approach[0] ?? []), ...(b.approach[1] ?? [])]);
  if (input.net) cover(input.net.roads.flatMap((r) => [r.line[0]!, r.line[r.line.length - 1]!]));
  return [...tiles.values()];
}

/** the parts of a mesh into one, compact; the ground under every point (the flat map draws everything as high as it is over its ground) */
function pack(parts: readonly { pos: Float32Array; col: Float32Array; nor: Float32Array }[], ground: (x: number, y: number) => number): SceneMesh {
  let floats = 0;
  for (const p of parts) floats += p.pos.length;
  const pos = new Float32Array(floats), col = new Uint16Array(floats), nor = new Int8Array(floats), gnd = new Float32Array(floats / 3);
  let at = 0;
  for (const p of parts) {
    pos.set(p.pos, at);
    for (let k = 0; k < p.pos.length; k++) {
      const c = p.col[k]! / 2;
      col[at + k] = c >= 1 ? 65535 : c <= 0 ? 0 : (c * 65535 + 0.5) | 0;
      nor[at + k] = Math.round(p.nor[k]! * 127);
    }
    at += p.pos.length;
  }
  for (let v = 0; v < gnd.length; v++) gnd[v] = ground(pos[v * 3]!, pos[v * 3 + 1]!);
  return { pos, col, nor, gnd };
}

/** one bridge as it is built: its line sampled in local metres, the ground under it, and what the build works out */
export interface Piece {
  b: BridgeSample;
  p: XY[];
  s: number[];
  ground: number[];
  /** unit normal (left) and unit tangent at every point */
  n: XY[];
  t: XY[];
  half: number;
  thick: number;
  z: number[];
  left: number[];
  right: number[];
  wallL: boolean[];
  wallR: boolean[];
  /** the ends that lie on another deck (`meetingOf`): no abutment there */
  onDeck?: [boolean, boolean];
  /** the outline of the bridge area it lies in (local metres), or null */
  area?: XY[] | null;
  /** the outline the hint tiles name (`man_made=bridge`, the rings near the piece, local metres): the first rule for the width, before `area` */
  outline?: XY[][] | null;
  /** how it is built, from the hints (`bridge:structure`, `bridge:support`): `forms.ts` builds arches, trusses, pylons and cables from them */
  structure?: string;
  support?: string;
  /** how far the ground under the deck was lowered to the ground without the bridge (m, the highest of any point): the terrain is dug out under it when it is more than a few decimetres */
  ridge?: number;
}

/** points of the decks in a grid of cells, to find the deck beside, over or under a place */
class Grid<T extends { x: number; y: number }> {
  private cells = new Map<string, T[]>();
  constructor(private size: number) {}
  add(v: T) { const k = `${Math.floor(v.x / this.size)},${Math.floor(v.y / this.size)}`; (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(v); }
  *near(x: number, y: number, r: number): Generator<T> {
    const c = this.size;
    for (let i = Math.floor((x - r) / c); i <= Math.floor((x + r) / c); i++)
      for (let j = Math.floor((y - r) / c); j <= Math.floor((y + r) / c); j++)
        for (const v of this.cells.get(`${i},${j}`) ?? []) if (Math.hypot(v.x - x, v.y - y) <= r) yield v;
  }
}

interface DeckPoint { x: number; y: number; z: number; half: number; layer: number; piece: number; i: number; tx: number; ty: number; rail: boolean; path?: boolean }

/** The ground as a build reads it: for an origin, the height (m) at local metres around it (x east, y north). Every group of bridges is solved in the frame of its own. */
export type GroundAt = (origin: readonly [number, number]) => (x: number, y: number) => number;

/** a group as it was solved: its pieces (in metres around `anchor`, the first point of its first piece) and where the piers of each stand */
interface SolvedGroup { anchor: [number, number]; pieces: Piece[]; stations: number[][] }

/** most groups kept solved (a bridge solved once is not solved again while it is among them) */
const SOLVED_GROUPS = 500;
const solvedGroups = new Map<string, SolvedGroup>();
/** forgets what was solved (for tests) */
export const forgetSolved = () => solvedGroups.clear();

/**
 * One group solved on its own, in the frame of its anchor: the heights, joined widths and piers come out the same for the same group
 * wherever the build's origin is, in what order the pieces came and what else is in view. The ground is read at the places themselves.
 */
function solveGroup(g: Group, groundAt: GroundAt): SolvedGroup {
  const anchor = g.members[0]!.line[0]!;
  const { toLocal } = localFrame(anchor);
  const ground = groundAt(anchor);
  const pieces = g.members.map((b) => samplePiece(b, toLocal, ground));
  solvePieces(pieces);
  joinSideBySide(pieces);
  return { anchor, pieces, stations: placePiers(pieces) };
}

/**
 * A solved group in the frame of another origin: the places of its points move (and are scaled by the other frame's metres per degree); heights,
 * widths and stations stay. The pieces carry the bridges as they are now (`members`: the same as when it was solved, but for what is not solved:
 * the ramps' roads, the ids).
 */
function inFrame(sg: SolvedGroup, members: readonly BridgeSample[], origin: readonly [number, number]): { pieces: Piece[]; stations: number[][] } {
  const [from, to] = [localFrame(sg.anchor), localFrame(origin)];
  const scale = to.kx / from.kx, dx = (sg.anchor[0] - origin[0]) * to.kx, dy = (sg.anchor[1] - origin[1]) * M_PER_DEG;
  const move = (p: XY): XY => [p[0] * scale + dx, p[1] + dy];
  return { pieces: sg.pieces.map((pc, k) => ({ ...pc, b: members[k]!, p: pc.p.map(move), area: pc.area ? pc.area.map(move) : pc.area, outline: pc.outline ? pc.outline.map((r) => r.map(move)) : pc.outline })), stations: sg.stations };
}

/**
 * The decks of the bridges, solved group by group (`bridgeGroups`), in the groups' order, each on its own; a group that was solved before (same key)
 * is taken from the cache unless `cache` is false (the ground of the build is incomplete). Pieces and piers come in the frame of `origin`.
 */
export function solveBridges(items: readonly BridgeSample[], origin: readonly [number, number], groundAt: GroundAt, cache = true): { pieces: Piece[]; stations: number[][] } {
  const pieces: Piece[] = [], stations: number[][] = [];
  for (const g of bridgeGroups(items)) {
    const had = solvedGroups.get(g.key);
    const sg = had ?? solveGroup(g, groundAt);
    // the newest last: what is dropped when the cache is full is what was used longest ago
    solvedGroups.delete(g.key);
    if (had || cache) {
      solvedGroups.set(g.key, sg);
      if (solvedGroups.size > SOLVED_GROUPS) solvedGroups.delete(solvedGroups.keys().next().value!);
    }
    const moved = inFrame(sg, g.members, origin);
    pieces.push(...moved.pieces);
    stations.push(...moved.stations);
  }
  return { pieces, stations };
}

export function buildScene(input: SceneInput, groundAt: GroundAt, cache = true): Scene {
const t0 = performance.now();
const { pal } = input;
// with the streets on the stage the deck's slab is what shows beside the carriageway: sidewalk, not a second asphalt 
const deckPal: Palette = input.net ? { ...pal, slab: pal.path } : pal;
const { toLocal, fromLocal } = localFrame(input.origin);
const ground = groundAt(input.origin);
const sink = new ShapeSink(input.origin);
/** the shapes of a bridge group: one unit for all of it, anchored at the first point of its first piece (the same for every build) */
const anchors = new Map<string, readonly [number, number]>();
const unitOf = (b: BridgeSample): UnitBuilder => {
  if (!anchors.has(b.group)) anchors.set(b.group, b.line[0]!);
  return sink.unit(`b:${b.group}`, anchors.get(b.group)!);
};
const stats = { forms: 0, piers: 0, ramps: 0, streets: 0, junctions: 0, aprons: 0, lines: 0, stairs: 0, msBridges: 0, msStreets: 0, msAssemble: 0, msTotal: 0 };
const parts: { pos: Float32Array; col: Float32Array; nor: Float32Array }[] = [];
let streetPart: DeckMesh | null = null;

  const { pieces, stations } = solveBridges(input.items, input.origin, groundAt, cache);

  // the steps of the street network: a bridge end they start at is reached by them, not by a ramp
  const steps = (input.net?.roads ?? []).filter((r) => r.cls === 'steps' && !r.bridge && r.line.length >= 2).map((r) => r.line.map(toLocal));
  const stepsFrom = (at: XY, toward: XY) => steps.some((l) => ([[l[0]!, l[1]!], [l[l.length - 1]!, l[l.length - 2]!]] as [XY, XY][]).some(([e, next]) => {
    if (Math.hypot(e[0] - at[0], e[1] - at[1]) > 2.5) return false;
    const [ux, uy] = [next[0] - e[0], next[1] - e[1]], [vx, vy] = [toward[0] - at[0], toward[1] - at[1]];
    return (ux * vx + uy * vy) / ((Math.hypot(ux, uy) * Math.hypot(vx, vy)) || 1) > 0.5;
  }));

  // the grounded ends of the decks, where a ramp that runs on to one becomes a link between the two
  const ends = pieces.flatMap((pc) => ([0, 1] as const).filter((e) => pc.b.grounded[e]).map((e) => ({ pc, e, at: pc.p[e === 0 ? 0 : pc.p.length - 1]! })));
  const linked = new Set<string>();
  /** the ramps (and links): the street on each takes its height (the steps that start on one stand on it); each is built as its walls */
  const ramps: { b: BridgeSample; lift: Lift; build: () => DeckMesh | null }[] = [];
  /** the roads that run on from the deck ends, by piece: the line of the piece is the deck and these in one (`lines.ts`) */
  const tails = new Map<number, Tail[]>();
  const tail = (k: number, t: Tail) => { (tails.get(k) ?? tails.set(k, []).get(k)!).push(t); };

  pieces.forEach((pc, k) => {
    const { b } = pc;
    const deck = buildDeck({ p: pc.p, s: pc.s, top: pc.z, ground: pc.ground, width: b.widthM, kind: b.kind, left: pc.left, right: pc.right, wallL: pc.wallL, wallR: pc.wallR, piers: stations[k], pierKind: b.kind === 'path' && (pc.wallL.some((w) => !w) || pc.wallR.some((w) => !w)) ? 'road' : b.kind, pal: deckPal });
    if (deck) { parts.push(deck); stats.piers += deck.piers; }
    // the bridge out of the terrain: the terrain model holds the deck's ridge, the terrain is lowered under the deck to the ground the solver stands it on
    if ((pc.ridge ?? 0) >= DIG_MIN_M) {
      const half = Math.max(...pc.left, ...pc.right);
      // at an end on another deck the terrain is that deck's: a dig reaching past its end would take the ground from under the ways that go on there
      const clear = half + DIG_EDGE_M + 3;
      const total = pc.s[pc.s.length - 1]!;
      const keep = pc.s.map((at) => (!pc.onDeck?.[0] || at >= clear) && (!pc.onDeck?.[1] || at <= total - clear));
      unitOf(b).dig(pc.p.filter((_, i) => keep[i]), pc.ground.filter((_, i) => keep[i]), half);
    }
    if (input.forms && (pc.structure || pc.support)) {
      const form = buildForm({ p: pc.p, s: pc.s, z: pc.z, ground: pc.ground, left: pc.left, right: pc.right, wallL: pc.wallL, wallR: pc.wallR, kind: b.kind, stations: stations[k]!, water: b.needs.filter((n) => n.on === 'water'), structure: pc.structure, support: pc.support, pal });
      if (form) { parts.push(form); stats.forms++; }
    }
    // the ramp on the road beyond each raised end that meets the ground
    for (const end of [0, 1] as const) {
      const i = end === 0 ? 0 : pc.p.length - 1;
      const rise = pc.z[i]! - pc.ground[i]!;
      const road = b.approach[end];
      if (!b.grounded[end] || pc.onDeck?.[end]) continue;
      // the terrain meets the deck's end on a level pad (not where steps climb to it: they reach a deck that stands high)
      const pad = (drop?: number) => {
        const nx = pc.p[end === 0 ? 1 : pc.p.length - 2]!, at = pc.p[i]!;
        const l = Math.hypot(at[0] - nx[0], at[1] - nx[1]) || 1;
        unitOf(b).pad(at, [(at[0] - nx[0]) / l, (at[1] - nx[1]) / l], pc.z[i]!, Math.max(pc.left[i]!, pc.right[i]!), pc.ground[i]!, drop);
      };
      if (!road || road.length < 2) { if (rise < RAMP_FROM_M) pad(); continue; }
      const local = road.map(toLocal);
      if (stepsFrom(local[0]!, local[1]!)) continue;
      pad(PAD_RAMP_DROP_M);
      const far = local[local.length - 1]!;
      const other = ends.find((o) => o.pc !== pc && Math.hypot(o.at[0] - far[0], o.at[1] - far[1]) < 1);
      if (other) {
        // two bridges with a short stretch of road between: one link from deck to deck (both ramps would end in the air over each other)
        const j = other.e === 0 ? 0 : other.pc.p.length - 1;
        const key = [`${b.id}:${end}`, `${other.pc.b.id}:${other.e}`].sort().join('|');
        if (linked.has(key) || Math.max(rise, other.pc.z[j]! - other.pc.ground[j]!) < RAMP_FROM_M) continue;
        linked.add(key);
        const line = linkLine(local, pc.z[i]!, other.pc.z[j]!, ground);
        if (line) {
          tail(k, { end, p: line.p, z: line.top });
          ramps.push({ b, lift: { p: line.p, z: line.top, half: b.widthM / 2 }, build: () => buildDeck({ ...line, width: b.widthM, kind: b.kind, solid: true, pal: deckPal }) });
          // a link that runs over the ground the terrain is raised to; one that spans a gap in the air (a viaduct with a short piece between) is not filled in
          if (line.top.every((z, k) => z - line.ground[k]! <= LINK_STRAIGHT_M + 0.5)) unitOf(b).bed(line.p, line.top, b.widthM / 2, line.ground);
        }
        continue;
      }
      if (rise < RAMP_FROM_M) continue;
      const line = rampLine(local, pc.z[i]!, ground);
      if (line) unitOf(b).bed(line.p, line.top, b.widthM / 2, line.ground);
      if (line) {
        tail(k, { end, p: line.p, z: line.top });
        ramps.push({ b, lift: { p: line.p, z: line.top, half: b.widthM / 2 }, build: () => buildDeck({ ...line, width: b.widthM, kind: b.kind, solid: true, pal: deckPal }) });
      }
    }
  });

  const t1 = performance.now();
  const lifts = new LiftIndex(ramps.map((r) => r.lift));
  // the portals of the tunnels: where each comes up (the street that ends there goes on into the mouth), with the cutting before it
  const cuttings = new Map<string, { at: XY; into: XY; half: number; cutting: ReturnType<typeof portalCut> }>();
  for (const b of input.items) {
    if (!b.tunnel) continue;
    const pts = b.line.map(toLocal);
    ([[0, 1], [pts.length - 1, pts.length - 2]] as const).forEach(([at, next], k) => {
      if (!b.portals[k]) return;
      const [p, q] = [pts[at]!, pts[next]!];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (l < 0.1) return;
      const into: XY = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
      cuttings.set(`${b.id}:${k}`, { at: p, into, half: b.widthM / 2, cutting: portalCut(p, [-into[0], -into[1]], ground) });
    });
  }
  const debug: SceneDebug | undefined = input.net?.debug ? { streets: [], junctions: [], forks: [], skipped: [], decks: [] } : undefined;
  // what the solver was given and what came of it, one entry per bridge piece
  if (debug) debug.decks = pieces.map((pc) => ({ id: pc.b.id, kind: pc.b.kind, layer: pc.b.layer, grounded: pc.b.grounded, joins: pc.b.joins.map((j) => j.map((o) => o.id)), needs: pc.b.needs, hints: pc.b.hints && { height: pc.b.hints.height, clearance: pc.b.hints.clearance }, p: pc.p, ground: pc.ground, z: pc.z, ...(pc.onDeck ? { onDeck: pc.onDeck } : {}) }));
  if (input.net) streetPart = buildStreets3d(input.net, pieces, ramps, lifts, toLocal, fromLocal, ground, pal, stats, sink, [...cuttings.values()].map((c) => ({ at: c.at, into: c.into, half: c.half, level: c.cutting.level, z: c.cutting.z })), debug);
  // the walls of every ramp: the road on it is a line of the map, the terrain under it is shaped up to it, the street slabs end at its foot
  for (const r of ramps) {
    const m = r.build();
    if (m) { parts.push(m); stats.ramps++; }
  }

  const tunnelLines: DeckLine[] = [];
  for (const b of input.items) {
    if (!b.tunnel) continue;
    const pts = b.line.map(toLocal);
    const levels: PortalLevel[] = [];
    // the way out of the ground: the heading at each end that comes up, pointing into the tunnel
    const ends: [number, number][] = [[0, 1], [pts.length - 1, pts.length - 2]];
    ends.forEach(([at], k) => {
      if (!b.portals[k]) return;
      const cut = cuttings.get(`${b.id}:${k}`);
      if (!cut) return;
      const { at: p, into, cutting } = cut;
      // the cutting before the portal is shaped into the terrain; the portal stands on the road's level at its foot
      levels.push({ end: k as 0 | 1, level: cutting.level });
      const lngLat = b.line[at]!;
      sink.unit(`t:${hash64(`${k}|${b.line.map((c) => `${Math.round(c[0] * 1e7)},${Math.round(c[1] * 1e7)}`).join(' ')}`)}`, lngLat).cut(cutting.line, cutting.z, b.widthM / 2);
      // the hill behind the face, across the opening (the headwall reaches up to it)
      const side: XY = [-into[1], into[0]];
      let behind = -Infinity;
      for (const o of [-1, 0, 1]) behind = Math.max(behind, ground(p[0] + into[0] * 2.5 + side[0] * o * b.widthM / 2, p[1] + into[1] * 2.5 + side[1] * o * b.widthM / 2));
      parts.push(buildPortal({ at: p, into, width: b.widthM, kind: b.kind, ground: cutting.level, behind, pal }));
    });
    // the road under the hill, from the cutting's level at a portal on
    if (levels.length) {
      const { p, s } = densify(roundLine(pts));
      const z = tunnelProfile(s, steadyGround(p.map(([x, y]) => ground(x, y)), s), levels, b.kind);
      const line = tunnelLine(b, p, z, fromLocal);
      if (line) tunnelLines.push(line);
    }
  }

  const t2 = performance.now();
  const lines = deckLines(pieces, tails, fromLocal);
  lines.lines.push(...tunnelLines);
  lines.tunnels = tunnelLines.map((l) => l.id).sort();
  stats.lines = lines.lines.length;
  const scene: Scene = { structures: pack(parts, ground), streets: pack(streetPart ? [streetPart] : [], ground), lines, stats, shapes: sink.finish(), ...(debug ? { debug } : {}) };
  stats.msBridges = t1 - t0;
  stats.msStreets = t2 - t1;
  stats.msAssemble = performance.now() - t2;
  stats.msTotal = performance.now() - t0;
  return scene;
}


/** a street point is carried by a lift (a ramp, a deck) where the lift is this much over the street's own height on the ground (m) */
const CARRIED_M = 0.3;
/** a carried street's edge reaches this far under its top (m): the ramp's walls or the deck's slab are under it, no wall down to the ground through the air */
const LIP_M = 0.15;
/** a deck carries a street (a bridge way) within its half width plus this (m): the way's line and the deck's rounded line differ a little */
const DECK_REACH_M = 1.5;
/** how far a street goes on into a tunnel's mouth (m), and how near its end must be to the portal to be the street of it (m) */
const PORTAL_MOUTH_M = 6;
const PORTAL_NEAR_M = 3;
/** where a tunnel comes up to the ground: the portal's place, the heading into the tunnel, the level of the road at its foot and along the cutting before it, half the tunnel's width */
interface Portal { at: XY; into: XY; level: number; z: number[]; half: number }
/**
 * A street's top never changes faster than MAX_STEEP along it: where it would (the terrain a pad or a bed raises beside the road's own height), the lower side is raised
 * (two sweeps along the way), never any point lowered.
 */
const MAX_STEEP = 1 / 8;
function easeTops(p: readonly XY[], top: number[]) {
  const d = (i: number) => Math.hypot(p[i]![0] - p[i - 1]![0], p[i]![1] - p[i - 1]![1]);
  for (let i = 1; i < top.length; i++) top[i] = Math.max(top[i]!, top[i - 1]! - MAX_STEEP * d(i));
  for (let i = top.length - 2; i >= 0; i--) top[i] = Math.max(top[i]!, top[i + 1]! - MAX_STEEP * d(i + 1));
}
/** a way crosses under a higher surface when that is this far under it or over it at most (m), is looked for this near (m) and its footprint is taken this much wider (m) */
const CROSS_BELOW_M = 0.15;
const CROSS_ABOVE_M = 1.5;
const CROSS_NEAR_M = 12;
const CROSS_MARGIN_M = 0.3;
/** the terrain under a flight of steps lies this far under its height (m), shaped in pieces of this many points */
const STAIR_CLEAR_M = 0.05;
const STAIR_PIECE = 6;
/** a street this near a cutting's wall is over it (m): more would count the road in the cutting itself */
const WALL_NEAR_M = 0.2;
/** a footway under a road lies this far under its asphalt (m): a little under the kerb */
const UNDER_ROAD_M = 0.07;
/** a measured carriageway is as high as the street's edge this far beside it (m) */
const BESIDE_M = 8;
/** two street ends are one joint within this (m), and at about this height (m) */
const JOINT_M = 1.2;
const JOINT_Z_M = 0.3;

/**
 * The street network as one system: every road, footway and cycle way of level 0 and every road and footway on a bridge deck as a slab (`buildStreet`), built
 * whole along its way. Its top is the terrain's plus a little, the height of the ramp or link where it runs along one (`lifts`: the walls of the ramp are built
 * under it, the street is its surface), and the deck's where it is a bridge way (`decks`: the deck's slab is under it). So the surface, the kerb, the centre line,
 * the arrows and the zebras are the same on the ground, on a ramp and on a deck, and where two streets meet they are at the same height there; a street end
 * that meets another is flat and overlaps it, only a dead end is round. Then the markings painted on the slabs and the flights of steps from end to end (a
 * flight reaches up to a deck end near it, else it stands on the ground or on a ramp under it, and its end is as high as the street it leads to; a flight too
 * low for steps is a footway slab). Raised roads that are no bridge (level 1 and 2 without `bridge`) stay the flat layer's; tunnels are lines of the map
 * (the street ends at its portal and goes on a few metres into the mouth, hidden in it).
 */
function buildStreets3d(net: RoadNetSample, pieces: readonly Piece[], rampPieces: readonly { b: BridgeSample; lift: Lift }[], lifts: LiftIndex, toLocal: (p: readonly [number, number]) => XY, fromLocal: (p: XY) => [number, number], ground0: (x: number, y: number) => number, pal: Palette, stats: { streets: number; junctions: number; aprons: number; stairs: number }, sink: ShapeSink, portals: readonly Portal[], debug?: SceneDebug): DeckMesh {
  const out = new Soup();
  // the terrain as it is DRAWN: shaped by the beds along the ramps, the pads at the bridge ends, the digs under the decks and the cuttings the build has asked for (they are all known: the bridges' loop is done), a
  // street lies on that, not under it; `ground0` is the raw ground the shapes were made from
  const drawn = (x: number, y: number) => sink.drawn(x, y, ground0(x, y));
  // what is built stands on the ground read smoothly (`levelground.ts`), under the same shapes: the terrain is shaped to it at the end
  const smooth0 = levelGround(ground0, toLocal, fromLocal);
  const ground = (x: number, y: number) => sink.drawn(x, y, smooth0(x, y));
  const deckEnds = new Grid<{ x: number; y: number; z: number }>(30);
  for (const pc of pieces) for (const i of [0, pc.p.length - 1]) deckEnds.add({ x: pc.p[i]![0], y: pc.p[i]![1], z: pc.z[i]! });
  const nearestEnd = (x: number, y: number, r: number) => {
    let best: { d: number; z: number } | undefined;
    for (const e of deckEnds.near(x, y, r)) { const d = Math.hypot(e.x - x, e.y - y); if (!best || d < best.d) best = { d, z: e.z }; }
    return best;
  };
  // the decks as lifts of their layer: the top of a street that is a bridge way
  const decks = new LiftIndex(pieces.filter((pc) => pc.b.kind !== 'rail' && pc.z.length === pc.p.length).map((pc) => ({ p: pc.p, z: pc.z, half: pc.half + DECK_REACH_M, tag: Math.min(2, pc.b.layer) })));
  // first the surfaces (every street, whole), then what is built on them: a street that ends on another has no round end there, and the paint takes the height
  // of the surface it lies on
  const surfaces = new SurfaceIndex();
  const streets: { p: XY[]; top: number[]; g: number[]; carried: boolean[]; r: RoadNetSample['roads'][number]; mouth: [boolean, boolean] }[] = [];
  const addStreet = (r: RoadNetSample['roads'][number], p: XY[], top: number[], g: number[], carried: boolean[], mouth: [boolean, boolean] = [false, false]) => {
    easeTops(p, top);
    surfaces.add(streets.length, p, top, r.width / 2);
    streets.push({ p, top, g, carried, r, mouth });
  };
  /** the streets before their surfaces are laid: the heights of those on the ground are evened out all together first */
  const laid: { r: RoadNetSample['roads'][number]; p: XY[]; top: number[]; g: number[]; carried: boolean[]; mouth: [boolean, boolean]; /** on a ramp, in a cutting or a tunnel's mouth: its height is not evened out */ held: boolean[] }[] = [];
  for (const r of net.roads) {
    if (r.line.length < 2 || r.cls === 'steps' || (r.bridge ? r.level < 1 : r.level !== 0)) continue;
    const { p, t } = streetLine(r.line.map(toLocal));
    // a bridge way takes the height of the deck that carries it; where no deck does (a stretch the solver built nothing for, or a way that runs past the deck's
    // end) it is built like a ground street, so every bridge way has a surface and joins the deck and the ground street with no cap
    const tag = r.bridge ? Math.min(2, r.level) : undefined;
    const base = r.path ? PATH_TOP : ROAD_TOP;
    const g = p.map(([x, y]) => ground(x, y));
    // a road that runs into a tunnel goes down in the cutting before its portal (the cuttings are shaped into the terrain after the streets: a road beside one
    // stays up)
    const inCut = p.map(([x, y], i) => {
      if (r.path || r.bridge) return false;
      const z = Math.min(...portals.map((q) => cutLevelAt(q, x, y, t[i]![0], t[i]![1]) ?? Infinity));
      if (!(z < g[i]!)) return false;
      g[i] = z;
      return true;
    });
    const deckZ = p.map(([x, y], i) => (tag === undefined ? undefined : decks.at(x, y, t[i]![0], t[i]![1], tag) ?? decks.at(x, y, undefined, undefined, tag)));
    {
      const lift = p.map(([x, y], i) => lifts.at(x, y, t[i]![0], t[i]![1]));
      // carried by a ramp or deck: the lift's height (the bed under a ramp is raised to it, the street is not to lie a step over it); else on the drawn terrain
      const carried = lift.map((v, i) => deckZ[i] !== undefined || (v !== undefined && v > ground0(p[i]![0], p[i]![1]) + base + CARRIED_M));
      // a lift's or a deck's height, but never under the drawn terrain (a deck end that lies on the ground: the pad and the bed are made to lie a little under it, a ridge the shapes leave is not driven through)
      // a lift's or a deck's height, but never under the drawn terrain (all the shapes: the beds and pads lie under their own surfaces by design, but another piece's pad may not
      // poke through this one's road)
      const top = g.map((v, i) => (deckZ[i] !== undefined ? Math.max(deckZ[i]!, v + base) : lift[i] !== undefined ? Math.max(v + base, lift[i]!) : v + base));
      const gs = g.map((v, i) => (carried[i] ? top[i]! - LIP_M : v));
      // a street that ends at a tunnel's portal goes on into the mouth, at the same width and the portal's level: the joint to the map's tunnel line lies inside it
      const mouth: [boolean, boolean] = [false, false];
      const held = lift.map((v, i) => v !== undefined || inCut[i]!);
      for (const end of [0, 1] as const) {
        const e = end === 0 ? p[0]! : p[p.length - 1]!;
        const pt = portals.find((q) => Math.hypot(q.at[0] - e[0], q.at[1] - e[1]) < PORTAL_NEAR_M);
        if (!pt) continue;
        const more: XY[] = [...(Math.hypot(pt.at[0] - e[0], pt.at[1] - e[1]) > 0.5 ? [pt.at] : []), [pt.at[0] + pt.into[0] * PORTAL_MOUTH_M * 0.5, pt.at[1] + pt.into[1] * PORTAL_MOUTH_M * 0.5], [pt.at[0] + pt.into[0] * PORTAL_MOUTH_M, pt.at[1] + pt.into[1] * PORTAL_MOUTH_M]];
        const z = pt.level + base;
        const add = <T,>(list: T[], v: T[]) => (end === 0 ? list.unshift(...v.reverse()) : list.push(...v));
        mouth[end] = true;
        add(p, more); add(top, more.map(() => z)); add(gs, more.map(() => z - LIP_M)); add(carried, more.map(() => false)); add(held, more.map(() => true));
      }
      laid.push({ r, p, top, g: gs, carried, mouth, held });
    }
  }
  const onGround = laid.filter((s) => !s.r.bridge).map((s) => ({ s, base: s.r.path ? PATH_TOP : ROAD_TOP }));
  const evened = onGround.map(({ s, base }) => ({ p: s.p, z: s.top.map((v) => v - base), fixed: s.carried.map((c, i) => c || s.held[i]!) }));
  evenOut(evened);
  onGround.forEach(({ s, base }, k) => evened[k]!.z.forEach((z, i) => {
    if (evened[k]!.fixed[i]) return;
    s.top[i] = z + base;
    s.g[i] = z;
  }));
  for (const s of laid) addStreet(s.r, s.p, s.top, s.g, s.carried, s.mouth);
  // Every deck and ramp piece gets a surface, always: where no net way carries it (a way that does not match the piece by position, heading or layer, or none) the
  // surface is built from the piece's own line, height and width (the carriageway is the deck without its kerbs), the stretches the net's streets leave bare only
  const own: { id: number; mid: BridgeSample['mid'] }[] = [];
  const bare = (b: BridgeSample, p: readonly XY[], z: readonly number[], level: number) => {
    const path = b.kind === 'path';
    const covered = p.map(([x, y], i) => surfaces.at(x, y, 0, -1, (id, sz) => { const o = streets[id]!.r; return o.level === level && o.path === path && Math.abs(sz - z[i]!) <= 0.5; }) !== undefined);
    const r: RoadNetSample['roads'][number] = { line: [], cls: path ? (b.cycle ? 'cycle' : 'footway') : 'residential', width: path ? Math.max(1.8, b.widthM - 0.8) : Math.max(2.4, b.widthM - 1.4), mid: path ? '' : b.mid, level, path, bridge: level >= 1 };
    let from = -1;
    for (let i = 0; i <= p.length; i++) {
      if (i < p.length && !covered[i]) { if (from < 0) from = i; continue; }
      if (from >= 0) {
        // one point more at each end that is covered: the stretches overlap, no gap
        const [a, e] = [Math.max(0, from - 1), Math.min(p.length, i + 1)];
        if (e - a >= 2) {
          const top = z.slice(a, e) as number[];
          own.push({ id: streets.length, mid: r.mid });
          addStreet(r, p.slice(a, e) as XY[], top, top.map((v) => v - LIP_M), top.map(() => true));
        }
      }
      from = -1;
    }
  };
  for (const pc of pieces) if (pc.b.kind !== 'rail' && pc.z.length === pc.p.length) bare(pc.b, pc.p, pc.z, Math.min(2, pc.b.layer));
  for (const rp of rampPieces) if (rp.b.kind !== 'rail') bare(rp.b, rp.lift.p, rp.lift.z, 0);
  // A street or path of a LOWER level that runs under a surface of a higher one (a riverside path under the bridge end, a road under a viaduct), at nearly its height,
  // is left out under that surface's footprint (its width and kerb, a little margin): it would lie on the road and win the depth test. Ways of one level that cross are
  // junctions, not touched; nor is a way that runs along the higher one (the road that goes on up a ramp), nor a stretch a lift carries. The cut ends are flat.
  const nBuilt = streets.length;
  const topLevel = Math.max(0, ...streets.map((s) => s.r.level));
  for (let id = 0; id < nBuilt && topLevel > 0; id++) {
    const st = streets[id]!;
    const level = st.r.level;
    if (level >= topLevel || st.p.length < 2) continue;
    const over = (x: number, y: number, z: number, margin: number, inside = false) => surfaces.at(x, y, margin, id, (o, oz, u) => streets[o]!.r.level > level && oz - z >= -CROSS_BELOW_M && oz - z <= CROSS_ABOVE_M && (!inside || (u > 0 && u < 1)));
    // a way no higher surface is near (the common case) is left whole
    if (!st.p.some(([x, y], i) => over(x, y, st.top[i]!, CROSS_NEAR_M))) continue;
    const q: XY[] = [], tp: number[] = [], gg: number[] = [], cr: boolean[] = [], hd: XY[] = [];
    for (let i = 0; i + 1 < st.p.length; i++) {
      const [a, b] = [st.p[i]!, st.p[i + 1]!], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, n = Math.max(1, Math.ceil(len / 1));
      for (let k = 0; k < n + (i + 2 === st.p.length ? 1 : 0); k++) {
        const u = k / n;
        q.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]);
        tp.push(st.top[i]! + (st.top[i + 1]! - st.top[i]!) * u);
        gg.push(st.g[i]! + (st.g[i + 1]! - st.g[i]!) * u);
        cr.push(st.carried[i]! && st.carried[i + 1]!);
        hd.push([(b[0] - a[0]) / len, (b[1] - a[1]) / len]);
      }
    }
    const out = q.map(([x, y], i) => {
      if (cr[i]) return false;
      const o = over(x, y, tp[i]!, KERB_W + CROSS_MARGIN_M + st.r.width / 2, true);
      // running along it is a continuation, not a crossing
      // (and not beside the end of the higher one: its footprint ends there, a street that passes the end of a deck is not under it)
      return !!o && Math.abs(o.tx * hd[i]![0] + o.ty * hd[i]![1]) < 0.7;
    });
    if (!out.some(Boolean)) continue;
    surfaces.kill(id);
    st.p = [];
    let from = -1;
    for (let i = 0; i <= q.length; i++) {
      if (i < q.length && !out[i]) { if (from < 0) from = i; continue; }
      if (from >= 0 && i - from >= 2) addStreet(st.r, q.slice(from, i), tp.slice(from, i), gg.slice(from, i), cr.slice(from, i), [from > 0, i < q.length]);
      from = -1;
    }
  }
  // where two roads of one level lie on each other (a fork, a slip road) they take one height, the higher: the kerb of neither stands over the other's asphalt
  for (let pass = 0; pass < 2; pass++) streets.forEach((st, id) => {
    if (st.p.length < 2 || st.r.path) return;
    let raised = false;
    st.p.forEach(([x, y], i) => {
      if (st.carried[i]) return;
      const o = surfaces.at(x, y, KERB_W, id, (other, z) => !streets[other]!.r.path && streets[other]!.r.level === st.r.level && z > st.top[i]! + 0.01 && z - st.top[i]! <= JOINT_Z_M);
      if (o) { st.top[i] = o.z; raised = true; }
    });
    if (raised) surfaces.retop(id, st.top);
  });
  // where roads meet, they are cut back and the middle is one surface with its own kerb (`junctions.ts`); footways and cycle ways run as before
  const junctions = findJunctions(streets.flatMap((s, id) => (s.p.length < 2 || s.r.path ? [] : [{ id, p: s.p, top: s.top, half: s.r.width / 2, level: s.r.level }])));
  const ends = new Grid<{ x: number; y: number; z: number; id: number }>(10);
  streets.forEach(({ p, top }, id) => { if (p.length < 2) return; for (const i of [0, p.length - 1]) ends.add({ x: p[i]![0], y: p[i]![1], z: top[i]!, id }); });
  // the ends of the ramps (their feet) are joints too: a street that ends there has no round end
  const pieceEnds = new Grid<{ x: number; y: number; z: number }>(10);
  for (const rp of rampPieces) for (const i of [0, rp.lift.p.length - 1]) pieceEnds.add({ x: rp.lift.p[i]![0], y: rp.lift.p[i]![1], z: rp.lift.z[i]! });
  const sameLevel = (level: number) => (id: number) => streets[id]!.r.level === level;
  /** a round end where the street ends free (a dead end), not where it meets another street's end or runs onto its surface at about the same height, nor at a deck end */
  const free = (e: XY, z: number, id: number, r: { path: boolean; level: number }) => {
    for (const o of ends.near(e[0], e[1], JOINT_M)) if (o.id !== id && Math.abs(o.z - z) <= JOINT_Z_M) return false;
    if (nearestEnd(e[0], e[1], 1.5)) return false;
    if ([...pieceEnds.near(e[0], e[1], 1.5)].some((o) => Math.abs(o.z - z) <= JOINT_Z_M)) return false;
    const on = surfaces.at(e[0], e[1], 0.2, id, (o, oz) => sameLevel(r.level)(o) && Math.abs(oz - z) <= JOINT_Z_M);
    return !on || (!r.path && streets[on.id]!.r.path);
  };
  /**
   * A footway or cycle way where it meets a road of its level (carriageway, kerb, junction) runs on under it, lower than the kerb: two slabs at nearly one
   * height would show through each other. Elsewhere it is as it was; the way comes back as it was where no road is near.
   */
  const underRoads = (p: readonly XY[], top: readonly number[], g: readonly number[], id: number, level: number) => {
    const roadZ = (x: number, y: number, z: number) => junctions.at(x, y, level)
      ?? surfaces.at(x, y, KERB_W, id, (o, oz, u) => !streets[o]!.r.path && streets[o]!.r.level === level && u >= 0 && u <= 1 && Math.abs(oz - z) <= CROSS_ABOVE_M)?.z;
    const q: XY[] = [], tp: number[] = [], gg: number[] = [];
    for (let i = 0; i + 1 < p.length; i++) {
      const [a, b] = [p[i]!, p[i + 1]!], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])));
      for (let k = 0; k < n + (i + 2 === p.length ? 1 : 0); k++) {
        const u = k / n;
        q.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]);
        tp.push(top[i]! + (top[i + 1]! - top[i]!) * u);
        gg.push(g[i]! + (g[i + 1]! - g[i]!) * u);
      }
    }
    let lowered = false;
    q.forEach(([x, y], i) => {
      const z = roadZ(x, y, tp[i]!);
      if (z === undefined || tp[i]! <= z - UNDER_ROAD_M) return;
      tp[i] = z - UNDER_ROAD_M;
      lowered = true;
    });
    return lowered ? { p: q, top: tp, ground: gg } : { p, top, ground: g };
  };
  out.upright = true;
  // The measured carriageways of the ground: they take the place of the estimated streets, which are still worked out (the sheet has their heights, beside a
  // street that of its edge) but not built where the sheet lies. What is painted there lies on it
  const sheet = net.areas?.length ? new AreaSheet(net.areas.map((rings) => rings.map((r) => r.map(toLocal))), (x, y) => junctions.at(x, y, 0) ?? surfaces.at(x, y, BESIDE_M, -1, (id) => sameLevel(0)(id) && !streets[id]!.r.path)?.z ?? ground(x, y) + ROAD_TOP) : undefined;
  sheet?.build(out, ground, KERB_W, pal);
  const measured = (a: XY, b: XY) => !!sheet && [0, 0.5, 1].every((t) => sheet.has(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t));
  const kerbs = new Map<number, Rgb[]>();
  streets.forEach(({ p, top, g, carried, r, mouth }, id) => {
    const n = p.length;
    if (n < 2) return;
    const surface = r.cls === 'cycle' ? pal.cycle : r.path ? pal.path : pal.road;
    // the kerb is a bridge's where the street is carried by a ramp or a deck, and turns into the street's own over KERB_TAPER away from it
    const lift = p.filter((_, i) => carried[i]);
    const kerbRgb = r.path ? undefined : p.map(([x, y], i) => {
      if (carried[i]) return pal.kerb;
      let d = nearestEnd(x, y, 20)?.d ?? Infinity;
      for (const [lx, ly] of lift) d = Math.min(d, Math.hypot(lx - x, ly - y));
      return kerbNear(pal, d);
    });
    if (kerbRgb) kerbs.set(id, kerbRgb);
    const caps = [!mouth[0] && free(p[0]!, top[0]!, id, r), !mouth[1] && free(p[n - 1]!, top[n - 1]!, id, r)] as const;
    const cut = junctions.cuts.get(id);
    const skip = sheet && !r.path && r.level === 0 && !r.bridge ? measured : undefined;
    // a footway or cycle way ends at the kerb of a road it meets: two slabs at nearly one height would show through each other
    if (!cut) buildStreet(out, { ...(r.path ? underRoads(p, top, g, id, r.level) : { p, top, ground: g }), half: r.width / 2, kerb: !r.path, surface, kerbRgb, caps, skip }, pal);
    else for (const part of leftOf(p, cut)) {
      const at = (v: readonly number[]) => part.from.map(({ i, u }) => (u === 0 ? v[i]! : v[i]! + (v[i + 1]! - v[i]!) * u));
      buildStreet(out, { p: part.p, top: at(top), ground: at(g), half: r.width / 2, kerb: !r.path, surface, kerbRgb: kerbRgb && part.from.map(({ i, u }) => kerbRgb[u > 0.5 ? i + 1 : i]!), caps: [!part.cutStart && caps[0], !part.cutEnd && caps[1]], skip }, pal);
    }
    stats.streets++;
    const centre = own.find((o) => o.id === id);
    if (centre?.mid) buildDashes(out, p, centre.mid, (x, y) => surfaces.at(x, y, 0.5, -1, sameLevel(r.level))?.z ?? ground(x, y) + ROAD_TOP, pal, (x, y) => junctions.at(x, y, r.level) !== undefined);
  });
  for (const f of junctions.forks) buildFork(out, f, pal.road, pal.groundKerb);
  for (const j of junctions.list) {
    const mid: XY = [0, 1].map((k) => j.ring.reduce((sum, q) => sum + q[k as 0 | 1], 0) / j.ring.length) as XY;
    if (j.level === 0 && j.ring.every((q) => measured(mid, [(mid[0] + q[0]) / 2, (mid[1] + q[1]) / 2]))) continue;
    // the kerb in the colour of the widest road's there
    const st = streets[j.street]!, rgb = kerbs.get(j.street);
    let near = 0;
    st.p.forEach(([x, y], i) => { if (Math.hypot(x - j.ring[0]![0], y - j.ring[0]![1]) < Math.hypot(st.p[near]![0] - j.ring[0]![0], st.p[near]![1] - j.ring[0]![1])) near = i; });
    buildJunction(out, j, ground, pal.road, rgb?.[near] ?? pal.groundKerb);
    stats.junctions++;
  }
  // where a deck is much wider than the way onto it, the ground widens to it (`aprons.ts`)
  const ways: Way[] = net.roads.filter((r) => !r.bridge && r.level === 0 && r.cls !== 'steps' && r.line.length >= 2).map((r) => ({ p: r.line.map(toLocal), half: r.width / 2 + (r.path ? 0 : KERB_W) }));
  for (const pc of pieces) {
    if (pc.b.kind === 'rail' || pc.z.length !== pc.p.length) continue;
    for (const end of [0, 1] as const) {
      if (!pc.b.grounded[end] || pc.b.joins[end].length || pc.onDeck?.[end]) continue;
      const i = end === 0 ? 0 : pc.p.length - 1, j = end === 0 ? 1 : pc.p.length - 2;
      const at = pc.p[i]!, from = pc.p[j]!, l = Math.hypot(at[0] - from[0], at[1] - from[1]) || 1;
      // left and right seen outwards: at the start of the line they are swapped
      const l0 = pc.wallL[i] ? pc.left[i]! : null, r0 = pc.wallR[i] ? pc.right[i]! : null;
      const built = buildApron(out, { at, out: [(at[0] - from[0]) / l, (at[1] - from[1]) / l], left: end === 0 ? r0 : l0, right: end === 0 ? l0 : r0, z: pc.z[i]! }, ways,
        (x, y) => surfaces.at(x, y, 0.5, -1, sameLevel(0))?.z ?? ground(x, y) + ROAD_TOP, ground, pal.path);
      if (built) stats.aprons++;
    }
  }
  out.upright = false;
  // a short way from one flight to the next slopes from the one's end to the other's: no level landing is made there (two would meet in a step across it)
  const flightEnds = net.roads.filter((r) => !r.bridge && r.cls === 'steps' && r.line.length >= 2).flatMap((r) => [toLocal(r.line[0]!), toLocal(r.line[r.line.length - 1]!)]);
  const atFlight = (q: XY) => flightEnds.some((e) => Math.hypot(e[0] - q[0], e[1] - q[1]) < JOINT_M);
  const links = ways.filter((w) => {
    const a = w.p[0]!, b = w.p[w.p.length - 1]!;
    const length = w.p.reduce((sum, q, i) => (i ? sum + Math.hypot(q[0] - w.p[i - 1]![0], q[1] - w.p[i - 1]![1]) : 0), 0);
    return length > JOINT_M && length < 2 * (STAIRS_LEN_M + STAIRS_BLEND_M) && atFlight(a) && atFlight(b);
  });
  const linked = (e: XY) => links.some((w) => [w.p[0]!, w.p[w.p.length - 1]!].some((q) => Math.hypot(e[0] - q[0], e[1] - q[1]) < JOINT_M));
  for (const r of net.roads) {
    if (r.bridge || r.line.length < 2 || r.cls !== 'steps') continue;
    const line = r.line.map(toLocal);
    const n = line.length;
    const land: { e: XY; out: XY; z: number }[] = [];
    let decked = false;
    const endTop = (e: XY, next: XY) => {
      const deck = nearestEnd(e[0], e[1], 3);
      const l = Math.hypot(next[0] - e[0], next[1] - e[1]) || 1;
      // a flight stands on the terrain as it is, not on the smoothed one (that would round off the head of a stair); a street at its end has the say (below)
      const own = deck ? deck.z : Math.max(drawn(e[0], e[1]) + PATH_TOP, lifts.at(e[0], e[1], (next[0] - e[0]) / l, (next[1] - e[1]) / l) ?? -Infinity);
      // the street the flight leads to (a footway, a road, a ramp, a deck): its top there, so the flight's end meets it with no step
      const z = surfaces.at(e[0], e[1], 0.3, -1, (_, sz) => Math.abs(sz - own) <= JOINT_Z_M)?.z ?? own;
      // the end on the ground: the terrain is levelled to it (the end on a deck stands high above the terrain, which stays)
      if (deck) decked = true;
      else if (!linked(e)) land.push({ e, out: [(e[0] - next[0]) / l, (e[1] - next[1]) / l], z: z - PATH_TOP });
      return z;
    };
    const top0 = endTop(line[0]!, line[1]!), top1 = endTop(line[n - 1]!, line[n - 2]!);
    // a flight with both ends on the ground follows it; one up to a deck spans the air
    const grounded = !decked;
    let under: { p: readonly XY[]; z: readonly number[] } | undefined;
    if (buildSteps(out, line, top0, top1, drawn, r.width, pal, r.hints, grounded ? drawn : undefined, (p, z) => { under = { p, z }; }) > 0) {
      stats.stairs++;
      const key = hash64(r.line.map((c) => `${Math.round(c[0] * 1e7)},${Math.round(c[1] * 1e7)}`).join(' '));
      if (land.length || grounded) {
        const unit = sink.unit(`s:${key}`, r.line[0]!);
        for (const l of land) unit.landing(l.e, l.out, l.z, r.width / 2, ground0(l.e[0], l.e[1]));
        // no terrain over the treads: lowered along the flight, in short pieces (a shape shapes nothing behind its first point)
        if (grounded && under) {
          const { p, z } = under;
          // a dig lowers all within its reach, up the slope too: each point takes the height that far up the flight, so no trench is dug under the treads
          const length = p.reduce((sum, q, i) => (i ? sum + Math.hypot(q[0] - p[i - 1]![0], q[1] - p[i - 1]![1]) : 0), 0);
          const up = Math.ceil((r.width / 2 + DIG_EDGE_M) / (length / (p.length - 1))) * Math.sign(z[z.length - 1]! - z[0]!);
          const deep = z.map((_, i) => z[Math.max(0, Math.min(z.length - 1, i + up))]! - STAIR_CLEAR_M);
          for (let i = 0; i + 1 < p.length; i += STAIR_PIECE - 1) unit.dig(p.slice(i, i + STAIR_PIECE), deep.slice(i, i + STAIR_PIECE), r.width / 2, true);
        }
      }
    } else if (r.level === 0) {
      // nearly level, no steps to build: the footway in the colour of steps, between the heights of its ends (the flat footway of the map steps aside)
      const { p, s } = densify(line, 1);
      const total = s[s.length - 1] ?? 0;
      const g = p.map(([x, y]) => drawn(x, y));
      const top = p.map((_, i) => top0 + ((top1 - top0) * s[i]!) / (total || 1));
      const own = { path: true, level: 0 };
      buildStreet(out, { p, top, ground: g, half: r.width / 2, kerb: false, surface: pal.steps, caps: [free(p[0]!, top[0]!, -1, own), free(p[p.length - 1]!, top[top.length - 1]!, -1, own)] }, pal);
    }
  }
  // paint: on the highest street surface of its level at its place (a little beyond the edge for the ends of a stripe), else on the ground (a bridge: nowhere
  // the stage built no street); on a ramp it is the street's surface too
  const streetAt = (level: number) => (x: number, y: number) => junctions.at(x, y, level) ?? surfaces.at(x, y, 0.5, -1, sameLevel(level))?.z ?? (level === 0 ? ground(x, y) + ROAD_TOP : decks.at(x, y, undefined, undefined, Math.min(2, level)) ?? ground(x, y) + ROAD_TOP);
  const paintAt = (level: number) => (x: number, y: number) => { const z = streetAt(level)(x, y); return level === 0 && sheet?.has(x, y) ? Math.max(z, sheet.z(x, y)) : z; };
  const built = (level: number) => (x: number, y: number) => surfaces.at(x, y, 0.5, -1, sameLevel(level)) !== undefined;
  /** the level a marking is painted for: 0 on the ground, the bridge's on a bridge, none for what is no bridge above ground */
  const levelOf = (m: { level: number; bridge: boolean }) => (m.bridge ? (m.level >= 1 ? m.level : -1) : m.level === 0 ? 0 : -1);
  for (const m of net.marks) {
    const lv = levelOf(m);
    if (lv < 0 || m.line.length < 2) continue;
    // no centre line across a junction, but what was measured there
    buildDashes(out, m.line.map(toLocal), m.mid, paintAt(lv), pal, (x, y) => (junctions.at(x, y, lv) !== undefined && !(lv === 0 && sheet?.has(x, y))) || (lv > 0 && !built(lv)(x, y)));
  }
  for (const a of net.arrows) {
    const lv = levelOf(a);
    const at = toLocal(a.at);
    if (lv >= 0 && (lv === 0 || built(lv)(at[0], at[1]))) buildArrow(out, at, a.rot, paintAt(lv), pal, a.kind);
  }
  for (const zb of net.zebras) {
    const lv = levelOf(zb);
    if (lv < 0 || !zb.stripes.length) continue;
    const stripes = zb.stripes.map((q) => q.map(toLocal));
    if (lv === 0 || stripes.every((q) => q.every(([x, y]) => built(lv)(x, y)))) buildZebra(out, stripes, paintAt(lv), pal);
  }
  if (debug) {
    debug.streets = streets.filter((s) => s.p.length >= 2).map((s) => ({ cls: s.r.cls, width: s.r.width, level: s.r.level, path: s.r.path, bridge: s.r.bridge, p: s.p, top: s.top, carried: s.carried }));
    debug.junctions = junctions.list.map((j) => ({ ring: j.ring, z: j.z, kerb: j.kerb, arms: j.arms, level: j.level }));
    debug.forks = junctions.forks;
    debug.skipped = junctions.skipped;
  }
  // where the terrain would be drawn over a street on the ground, or lies well under it, it is shaped to it (`streetbeds.ts`); last, nothing here is built on the result
  buildCutWalls(out, portals, smooth0, (x, y) => surfaces.at(x, y, WALL_NEAR_M)?.z, pal);
  shapeStreets(sink, streets.filter((s) => !s.r.bridge && s.r.level === 0).map((s) => ({ p: s.p, top: s.top, carried: s.carried, mouth: s.mouth, width: s.r.width, path: s.r.path })), drawn, ground0, fromLocal);
  return { pos: new Float32Array(out.pos), col: new Float32Array(out.col), nor: new Float32Array(out.nor), piers: 0 };
}


/** a bridge's line rounded, sampled and stood on the ground (read steadily: a tree or a stray pixel of the terrain does not lift it) */
export function samplePiece(b: BridgeSample, toLocal: (p: readonly [number, number]) => XY, ground: (x: number, y: number) => number): Piece {
  const { p, s } = densify(roundLine(b.line.map(toLocal)));
  const nm = sideNormals(p);
  const n = nm.map(([x, y]) => { const l = Math.hypot(x, y) || 1; return [x / l, y / l] as XY; });
  const half = b.widthM / 2;
  // the model contains the bridge itself (a ridge up to the deck): the ground is the ground beside it, `freeground.ts`
  const read = p.map(([x, y]) => ground(x, y));
  const centre = steadyGround(read, s);
  // an end where the bridge goes on in another piece is no abutment
  const abutments: [boolean, boolean] = [b.grounded[0] && !b.joins[0].length, b.grounded[1] && !b.joins[1].length];
  const g = steadyGround(groundWithoutBridge(p, n, s, endsFromRoad(p, s, read, ground, abutments), half, ground, b.grounded), s);
  return {
    ridge: Math.max(0, ...centre.map((c, i) => c - g[i]!)),
    b, p, s, ground: g, n, t: n.map(([x, y]) => [y, -x] as XY), half, thick: THICKNESS[b.kind], z: [],
    // the half widths along the miter normals of deck.ts: a corner is as wide as a straight
    left: nm.map(([x, y]) => half / (Math.hypot(x, y) || 1)), right: nm.map(([x, y]) => half / (Math.hypot(x, y) || 1)),
    wallL: p.map(() => true), wallR: p.map(() => true), area: b.area ? b.area.map(toLocal) : null,
    ...(b.hints ? { outline: b.hints.outline ? b.hints.outline.rings.map((r) => r.map(toLocal)) : null, structure: b.hints.structure, support: b.hints.support } : {}),
  };
}

/** The heights of all decks: run by run (pieces that meet end to end), the lowest layers first, so a deck over another clears it. */
export function solvePieces(pieces: Piece[]) {
  const index = new Map(pieces.map((pc, k) => [pc.b.id, k]));
  const parent = pieces.map((_, k) => k);
  const find = (k: number): number => { while (parent[k] !== k) { parent[k] = parent[parent[k]!]!; k = parent[k]!; } return k; };
  pieces.forEach((pc, k) => { for (const j of pc.b.joins.flat()) { const o = index.get(j.id); if (o !== undefined) { const [a, b] = [find(k), find(o)]; if (a !== b) parent[a] = b; } } });
  const runs = new Map<number, number[]>();
  pieces.forEach((_, k) => { const r = find(k); (runs.get(r) ?? runs.set(r, []).get(r)!).push(k); });
  // on one layer, what runs onto another deck comes after it: it takes that deck's height
  const runsOn = (run: number[]) => run.some((k) => ([0, 1] as const).some((end) => !pieces[k]!.b.joins[end].length
    && pieces.some((q, o) => find(o) !== find(k) && q.p.some((_, i) => i + 1 < q.p.length && footOn(q, i, pieces[k]!.p[end === 0 ? 0 : pieces[k]!.p.length - 1]!).d < MEET_M))));
  const order = [...runs.values()]
    .map((run) => ({ run, layer: Math.max(...run.map((k) => pieces[k]!.b.layer)), on: runsOn(run) ? 1 : 0 }))
    .sort((a, b) => a.layer - b.layer || a.on - b.on)
    .map((r) => r.run);
  const solved = new Grid<DeckPoint>(30);
  const meetings: Meeting[] = [];
  for (const run of order) {
    const input: ProfilePiece[] = run.map((k) => {
      const pc = pieces[k]!;
      const met = ([0, 1] as const).map((end) => meetingOf(pieces, solved, k, end));
      for (const m of met) if (m) meetings.push(m);
      return {
        meets: [met[0]?.z, met[1]?.z],
        id: pc.b.id, kind: pc.b.kind, thick: pc.thick, p: pc.p, s: pc.s, ground: pc.ground, needs: pc.b.needs, grounded: pc.b.grounded, joins: pc.b.joins,
        hint: pc.b.hints && (pc.b.hints.height !== undefined || pc.b.hints.clearance !== undefined) ? { height: pc.b.hints.height, clearance: pc.b.hints.clearance } : undefined,
        below: (i) => {
          const [x, y] = pc.p[i]!;
          let top: number | undefined;
          for (const o of solved.near(x, y, pc.half + 16)) {
            // nor is one this piece ends on: they meet there
            if (met.some((m) => m?.onto === o.piece)) continue;
            if (o.layer >= pc.b.layer || Math.hypot(o.x - x, o.y - y) > pc.half + o.half) continue;
            // a deck that runs the same way beside it is its neighbour, not under it (a sidewalk mapped a layer lower than its road)
            if (Math.abs(o.tx * pc.t[i]![0] + o.ty * pc.t[i]![1]) > 0.85) continue;
            top = Math.max(top ?? -Infinity, o.z);
          }
          return top;
        },
      };
    });
    const z = solveProfiles(input);
    for (const k of run) {
      const pc = pieces[k]!;
      pc.z = z.get(pc.b.id) ?? pc.ground.map((g) => g + 0.12);
      pc.p.forEach(([x, y], i) => solved.add({ x, y, z: pc.z[i]!, half: pc.half, layer: pc.b.layer, piece: k, i, tx: pc.t[i]![0], ty: pc.t[i]![1], rail: pc.b.kind === 'rail' }));
    }
  }
  alignCompanions(pieces);
  meetAgain(pieces, meetings);
}

/** an end this close to another deck's line lies on it (m) */
const MEET_M = 1;

/** the end of piece `piece` that lies on the deck of `onto`, at `t` between its points `i` and `i + 1`, where that is `z` high */
interface Meeting { piece: number; end: 0 | 1; onto: number; i: number; t: number; z: number }

/** how far a place is from segment `i` of a deck's line, and where along it (0 to 1) it comes closest */
function footOn(q: Piece, i: number, [x, y]: XY): { d: number; t: number } {
  const a = q.p[i]!, b = q.p[i + 1]!;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return { d: Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t), t };
}

/** The deck, among those solved already, that an end of a piece runs onto, if it goes on in no other piece. */
function meetingOf(pieces: readonly Piece[], solved: Grid<DeckPoint>, k: number, end: 0 | 1): Meeting | undefined {
  const pc = pieces[k]!;
  if (pc.b.joins[end].length) return undefined;
  const at = pc.p[end === 0 ? 0 : pc.p.length - 1]!;
  let best: (Meeting & { d: number }) | undefined;
  for (const o of solved.near(at[0], at[1], 20)) {
    const q = pieces[o.piece]!;
    if (o.piece === k || o.i + 1 >= q.p.length) continue;
    const { d, t } = footOn(q, o.i, at);
    if (d < (best?.d ?? MEET_M)) best = { d, piece: k, end, onto: o.piece, i: o.i, t, z: q.z[o.i]! + (q.z[o.i + 1]! - q.z[o.i]!) * t };
  }
  return best;
}

/** A sidewalk moves to its road's height after the profiles (`alignCompanions`): the ends that lie on it move with it, fading out along their piece. */
function meetAgain(pieces: readonly Piece[], meetings: readonly Meeting[]) {
  for (const m of meetings) {
    const pc = pieces[m.piece]!, q = pieces[m.onto]!;
    const n = pc.p.length, total = pc.s[n - 1]! || 1;
    const by = q.z[m.i]! + (q.z[m.i + 1]! - q.z[m.i]!) * m.t - pc.z[m.end === 0 ? 0 : n - 1]!;
    pc.z = pc.z.map((z, i) => z + by * (m.end === 0 ? 1 - pc.s[i]! / total : pc.s[i]! / total));
    pc.onDeck = [pc.onDeck?.[0] || m.end === 0, pc.onDeck?.[1] || m.end === 1];
  }
}


/** a footway on another layer than the road beside it is its sidewalk only within this height of it (m): further, they are two bridges */
const OTHER_LAYER_M = 6;
/** a footway within this of a road runs along it (m) */
const COMPANION_M = 22;
/** over this much of its length (share) it must run along a road to be taken as its sidewalk */
const COMPANION_SHARE = 0.5;
/** where a sidewalk leaves its road, the height it took from it fades out over this long (m) */
const COMPANION_FADE_M = 60;

/**
 * A footway or cycle way that runs along a road (the same way, on any layer) is its sidewalk: it is as high as the road, not on a profile of its own (it
 * would climb faster, and stand some 40 m over the road at the foot of a long bridge). Where it leaves the road, the height it took fades into
 * its own over COMPANION_FADE_M. Heights are those of the road's top.
 */
export function alignCompanions(pieces: Piece[]) {
  const roads = new Grid<{ x: number; y: number; z: number; tx: number; ty: number; layer: number }>(30);
  let any = false;
  for (const pc of pieces) {
    if (pc.b.kind !== 'road') continue;
    any = true;
    pc.p.forEach(([x, y], i) => roads.add({ x, y, z: pc.z[i]!, tx: pc.t[i]![0], ty: pc.t[i]![1], layer: pc.b.layer }));
  }
  if (!any) return;
  for (const pc of pieces) {
    if (pc.b.kind !== 'path') continue;
    const n = pc.p.length;
    const delta: (number | null)[] = pc.p.map(([x, y], i) => {
      let best: { d: number; z: number } | null = null;
      for (const o of roads.near(x, y, COMPANION_M)) {
        // running the same way beside it; on another layer too (a sidewalk is often tagged a layer lower than its road), if not far above or below it
        if (Math.abs(o.tx * pc.t[i]![0] + o.ty * pc.t[i]![1]) < 0.85) continue;
        if (o.layer !== pc.b.layer && Math.abs(o.z - pc.z[i]!) > OTHER_LAYER_M) continue;
        const d = Math.hypot(o.x - x, o.y - y);
        if (!best || d < best.d) best = { d, z: o.z };
      }
      return best ? best.z - pc.z[i]! : null;
    });
    const covered: number[] = [];
    delta.forEach((v, i) => { if (v !== null) covered.push(i); });
    if (covered.length < 3 || covered.length < n * COMPANION_SHARE) continue;
    const own = pc.z.slice();
    for (let i = 0; i < n; i++) {
      if (delta[i] !== null) { pc.z[i] = own[i]! + delta[i]!; continue; }
      let j = covered[0]!;
      for (const c of covered) if (Math.abs(pc.s[c]! - pc.s[i]!) < Math.abs(pc.s[j]! - pc.s[i]!)) j = c;
      const w = Math.max(0, 1 - Math.abs(pc.s[j]! - pc.s[i]!) / COMPANION_FADE_M);
      pc.z[i] = own[i]! + delta[j]! * w;
    }
  }
}

/**
 * Decks side by side as one: a bridge with a way per direction (and a footway beside them) is mapped as several lines a few metres apart. Where a
 * deck's edge comes within MERGE_GAP_M of another's, at about its height and running the same way, each widens to the middle between them, both
 * take the higher height there, and the edge between them gives way. Railways join railways only.
 */
export function joinSideBySide(pieces: Piece[]) {
  const grid = new Grid<DeckPoint>(30);
  pieces.forEach((pc, k) => pc.p.forEach(([x, y], i) => grid.add({ x, y, z: pc.z[i]!, half: pc.half, layer: pc.b.layer, piece: k, i, tx: pc.t[i]![0], ty: pc.t[i]![1], rail: pc.b.kind === 'rail', path: pc.b.kind === 'path' })));
  const raise: number[][] = pieces.map((pc) => pc.z.slice());
  type Hit = { d: number; z: number; /** 'walk': this is the footway beside a road, 'road': this is the road with the footway beside it */ with: 'walk' | 'road' | null; half: number };
  pieces.forEach((pc, k) => {
    const rail = pc.b.kind === 'rail';
    const path = pc.b.kind === 'path';
    pc.p.forEach(([x, y], i) => {
      const [nx, ny] = pc.n[i]!, [tx, ty] = pc.t[i]!;
      const best: [Hit | null, Hit | null] = [null, null];
      for (const o of grid.near(x, y, pc.half + 2 * SIDEWALK_GAP_M + 12)) {
        if (o.piece === k || o.rail !== rail) continue;
        if (Math.abs(o.tx * tx + o.ty * ty) < 0.85 || Math.abs(o.z - pc.z[i]!) > JOIN_STEP_M) continue;
        const dx = o.x - x, dy = o.y - y;
        if (Math.abs(dx * tx + dy * ty) > 3.5) continue;
        const lateral = dx * nx + dy * ny;
        const gap = Math.abs(lateral) - pc.half - o.half;
        // a footway and a road: the footway is the road's sidewalk (on a long bridge it hangs on the outside of the cables, a dozen metres off)
        const sidewalk = !rail && (path !== !!o.path);
        if (Math.abs(lateral) < 1 || gap > (sidewalk ? SIDEWALK_GAP_M : MERGE_GAP_M)) continue;
        const side = lateral > 0 ? 0 : 1;
        if (!best[side] || Math.abs(lateral) < best[side]!.d) best[side] = { d: Math.abs(lateral), z: o.z, with: sidewalk ? (path ? 'walk' : 'road') : null, half: o.half };
      }
      const miter = 1 / (pc.half ? pc.left[i]! / pc.half : 1);
      best.forEach((hit, side) => {
        if (!hit) return;
        // the footway reaches over the whole gap to the road's edge; the road stays as it is; two roads (or two footways) meet in the middle
        const reach = (hit.with === 'walk' ? Math.max(pc.half, hit.d - hit.half + 0.05) : hit.with === 'road' ? pc.half : Math.max(pc.half, hit.d / 2 + 0.05)) / miter;
        if (side === 0) { pc.left[i] = reach; pc.wallL[i] = false; } else { pc.right[i] = reach; pc.wallR[i] = false; }
        raise[k]![i] = Math.max(raise[k]![i]!, hit.z);
      });
    });
  });
  pieces.forEach((pc, k) => { pc.z = raise[k]!; });
  fitToAreas(pieces);
  clearOverlaps(pieces);
}

/** a deck reaches out to its area's outline up to this far beyond its own edge, and is narrowed to it down to this share of its width (m, share) */
const AREA_REACH_M = 6;
const AREA_LEAST = 0.6;
/** the same for the outline the hint tiles name: it is the width of the structure as OpenStreetMap maps it, so it may reach further (a deck mapped as one line on a bridge of six lanes); a deck is never wider than HINT_MAX_HALF_M a side, nor narrower than HINT_MIN_HALF_M */
const HINT_REACH_M = 14;
/** at an end of a deck where the hint outline ends too, its last metres keep the width found this far in (m); the outline is looked for this far beyond the end (m) */
const END_M = 12;
const BEYOND_M = 4;
const STEADY_M = 2;
const HINT_LEAST = 0.4;
const HINT_MAX_HALF_M = 30;
const HINT_MIN_HALF_M = 1;

/** does the outline end where the deck does: a little beyond this end of its line there is no outline any more */
function endsOutline(rings: readonly (readonly XY[])[], p: readonly XY[], s: readonly number[], end: number): boolean {
  let from = end;
  const step = end === 0 ? 1 : -1;
  while (p[from + step] && Math.abs(s[from]! - s[end]!) < 1) from += step;
  const dx = p[end]![0] - p[from]![0], dy = p[end]![1] - p[from]![1];
  const l = Math.hypot(dx, dy) || 1;
  const x = p[end]![0] + (dx / l) * BEYOND_M, y = p[end]![1] + (dy / l) * BEYOND_M;
  return !rings.some((r) => r.reduce((inside, a, i) => {
    const b = r[(i + r.length - 1) % r.length]!;
    return (a[1] > y) !== (b[1] > y) && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]) ? !inside : inside;
  }, false));
}

/** how far from (x, y) along (dx, dy) the outline is crossed first, or Infinity */
function toOutline(ring: readonly XY[], x: number, y: number, dx: number, dy: number): number {
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j]!, [bx, by] = ring[i]!;
    const ex = bx - ax, ey = by - ay;
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((ax - x) * ey - (ay - y) * ex) / den;
    const u = ((ax - x) * dy - (ay - y) * dx) / den;
    if (t > 0 && u >= 0 && u <= 1) best = Math.min(best, t);
  }
  return best;
}

/**
 * A bridge mapped as an area too: on every side where a deck has its own edge (no deck beside it), the deck reaches out to the outline (the
 * sidewalks and the structure the map draws), its edge standing there; where the outline is narrower, the deck is narrowed to it. The outline of
 * the hint tiles (`outline`, several rings where it is cut at tile edges) comes first, with a wider reach; else the one of the base map (`area`).
 */
export function fitToAreas(pieces: Piece[]) {
  const others = new Grid<{ x: number; y: number; piece: number; half: number }>(30);
  pieces.forEach((pc, k) => pc.p.forEach(([x, y]) => others.add({ x, y, piece: k, half: pc.half })));
  pieces.forEach((pc, k) => {
    const hinted = !!pc.outline?.length;
    const rings = (hinted ? pc.outline! : pc.area ? [pc.area] : []).filter((r) => r.length >= 4);
    if (!rings.length) return;
    const [reachM, least] = hinted ? [HINT_REACH_M, HINT_LEAST] : [AREA_REACH_M, AREA_LEAST];
    for (const side of [1, -1]) {
      // the distance out to the outline at every point, where nothing else lies between (another deck of the bridge, a sidewalk)
      const d = pc.p.map(([x, y], i) => {
        const own = side > 0 ? pc.wallL[i] : pc.wallR[i];
        if (!own) return NaN;
        const [nx, ny] = pc.n[i]!;
        const out = Math.min(...rings.map((ring) => toOutline(ring, x, y, nx * side, ny * side)));
        // a hint outline is the structure itself: followed as far as a deck may be wide, however far off its middle the way runs
        if (!Number.isFinite(out) || out > Math.max(pc.half + reachM, hinted ? HINT_MAX_HALF_M : 0)) return NaN;
        for (const o of others.near(x, y, out + 10)) {
          if (o.piece === k) continue;
          const along = (o.x - x) * nx * side + (o.y - y) * ny * side;
          const across = Math.abs((o.x - x) * ny - (o.y - y) * nx);
          if (along > 0 && along - o.half < out && across < 4) return NaN;
        }
        return out;
      });
      // where deck and outline end together, the rays near the end cross the outline's end edge or miss it: without this the deck runs to a point there
      if (hinted) for (const end of [0, pc.p.length - 1]) {
        if (!endsOutline(rings, pc.p, pc.s, end)) continue;
        const step = end === 0 ? 1 : -1;
        let ref = end;
        while (pc.p[ref + step] && Math.abs(pc.s[ref]! - pc.s[end]!) < END_M) ref += step;
        // only from a width that holds there and on inwards: a stray crossing must not widen the whole end
        const inner = [0, 1, 2].map((k) => d[ref + k * step] ?? NaN).sort((a, b) => a - b);
        if (!(inner[2]! - inner[0]! <= STEADY_M)) continue;
        const width = inner[1]!;
        for (let i = end; i !== ref; i += step) if ((side > 0 ? pc.wallL[i] : pc.wallR[i]) && !(d[i]! >= width)) d[i] = width;
      }
      // steady along the deck: the median of a few points (the outline flares into wing walls at the ends, a stray corner spikes)
      pc.p.forEach((_, i) => {
        const near = d.slice(Math.max(0, i - 3), i + 4).filter((v) => !Number.isNaN(v)).sort((a, b) => a - b);
        if (Number.isNaN(d[i]!) || near.length < 3) return;
        // the half widths are along the corner's miter: the share of a straight one (this side's, not yet changed)
        const miter = (side > 0 ? pc.left[i]! : pc.right[i]!) / pc.half;
        let width = Math.max(pc.half * least, Math.min(d[i]!, near[near.length >> 1]!));
        if (hinted) width = Math.min(HINT_MAX_HALF_M, Math.max(HINT_MIN_HALF_M, width));
        const reach = width * miter;
        if (side > 0) pc.left[i] = reach; else pc.right[i] = reach;
      });
    }
  });
}

/** an edge this far inside another deck's edge stands on that deck (m) */
const ON_DECK_M = 0.3;
/** a deck that lies on a wider one sinks this far under its surface, so that the two do not flicker through each other (m) */
const UNDER_M = 0.04;

/**
 * Where two decks overlap at one height (one forks off another or merges into it, two cross at a junction), the edge (fascia, truss) of one that stands on the
 * other is left out, and where one overlaps a wider one (the slip road at the gore) it sinks a few centimetres under it.
 */
export function clearOverlaps(pieces: Piece[]) {
  const grid = new Grid<DeckPoint>(30);
  let widest = 0;
  pieces.forEach((pc, k) => {
    widest = Math.max(widest, pc.half);
    pc.p.forEach(([x, y], i) => grid.add({ x, y, z: pc.z[i]!, half: pc.half, layer: pc.b.layer, piece: k, i, tx: pc.t[i]![0], ty: pc.t[i]![1], rail: pc.b.kind === 'rail' }));
  });
  const along = STEP_M / 2 + 0.5;
  /** the deck point of another piece whose surface holds (x, y) at height z at least `inset` inside its edge */
  const holder = (k: number, x: number, y: number, z: number, inset: number) => {
    for (const o of grid.near(x, y, widest + along)) {
      if (o.piece === k || Math.abs(o.z - z) > JOIN_STEP_M) continue;
      const dx = x - o.x, dy = y - o.y;
      if (Math.abs(dx * o.tx + dy * o.ty) > along) continue;
      if (Math.abs(dy * o.tx - dx * o.ty) < o.half - inset) return o;
    }
    return undefined;
  };
  const sink = pieces.map((pc) => pc.z.map(() => false));
  pieces.forEach((pc, k) => {
    pc.p.forEach(([x, y], i) => {
      const [nx, ny] = pc.n[i]!, z = pc.z[i]!;
      if (pc.wallL[i] && holder(k, x + nx * pc.half, y + ny * pc.half, z, ON_DECK_M)) pc.wallL[i] = false;
      if (pc.wallR[i] && holder(k, x - nx * pc.half, y - ny * pc.half, z, ON_DECK_M)) pc.wallR[i] = false;
      // the two surfaces overlap where the centre lines are closer than the half widths together
      const o = holder(k, x, y, z, 0.1 - pc.half);
      if (o && (o.half > pc.half || (o.half === pc.half && o.piece < k))) sink[k]![i] = true;
    });
  });
  pieces.forEach((pc, k) => { pc.z = pc.z.map((z, i) => (sink[k]![i] ? z - UNDER_M : z)); });
}

/** how far apart piers stand by the height of the deck over the ground: low decks on short spans, high ones on long (m) */
export const pierSpacing = (h: number) => Math.min(120, Math.max(24, 18 + 1.2 * (Number.isFinite(h) ? h : 0)));

/**
 * Where piers stand on every deck (m along each). Every span is as long as the height asks for; a pier that would stand on a road, a railway or
 * a narrow river under the deck moves along by up to a quarter span to clear it, or is left out. Decks are done longest first, and the decks
 * beside one take its piers' places, so the piers of joined decks stand in line, as one row of bents.
 */
export function placePiers(pieces: readonly Piece[]): number[][] {
  const out: number[][] = pieces.map(() => []);
  const placed = new Grid<{ x: number; y: number; tx: number; ty: number }>(40);
  const order = pieces.map((_, k) => k).sort((a, b) => pieces[b]!.s[pieces[b]!.s.length - 1]! - pieces[a]!.s[pieces[a]!.s.length - 1]!);
  for (const k of order) {
    const pc = pieces[k]!;
    const n = pc.p.length;
    const total = pc.s[n - 1]!;
    if (total < 20) continue;
    const at = (d: number) => {
      let i = 0;
      while (i < n - 2 && pc.s[i + 1]! < d) i++;
      const t = Math.min(1, Math.max(0, (d - pc.s[i]!) / ((pc.s[i + 1]! - pc.s[i]!) || 1)));
      const mix = (a: readonly number[]) => a[i]! + (a[i + 1]! - a[i]!) * t;
      return { i, x: pc.p[i]![0] + (pc.p[i + 1]![0] - pc.p[i]![0]) * t, y: pc.p[i]![1] + (pc.p[i + 1]![1] - pc.p[i]![1]) * t, h: mix(pc.z) - pc.thick - mix(pc.ground) };
    };
    // what a pier may not stand on: a road or railway under the deck, a river narrow enough to be spanned (a wide one has piers in it)
    const blocked = (d: number) => pc.b.needs.some((r) => (r.on === 'line' || r.to - r.from < 80) && d >= r.from - 1.5 && d <= r.to + 1.5);
    const clearOf = (d: number, span: number): number | null => {
      for (let shift = 0; shift <= span / 4; shift++) for (const c of [d - shift, d + shift]) if (c > 4 && c < total - 4 && !blocked(c)) return c;
      return null;
    };
    // the places the piers of decks beside this one ask for
    const wanted: number[] = [];
    pc.p.forEach(([x, y], i) => {
      const [tx, ty] = pc.t[i]!, [nx, ny] = pc.n[i]!;
      for (const q of placed.near(x, y, pc.half + MERGE_GAP_M + 20)) {
        if (Math.abs(q.tx * tx + q.ty * ty) < 0.85) continue;
        const along = (q.x - x) * tx + (q.y - y) * ty;
        if (Math.abs(along) > 3.01 || Math.abs((q.x - x) * nx + (q.y - y) * ny) < 1.5) continue;
        const d = pc.s[i]! + along;
        if (d > 4 && d < total - 4 && !wanted.some((w) => Math.abs(w - d) < 4)) wanted.push(d);
      }
    });
    wanted.sort((a, b) => a - b);
    const mine: number[] = [];
    let d = 0;
    // every span is at least 24 m: the loop cannot run more often than that, whatever the heights are
    for (let guard = 0; guard < total / 24 + 2; guard++) {
      const h = at(Math.min(total, d + 10)).h;
      const span = pierSpacing(Number.isFinite(h) ? Math.max(0, h) : 0);
      const next = wanted.find((w) => w > d + span * 0.5 && w < d + span * 1.5);
      const target = next ?? d + span;
      if (target >= total - span * 0.35) break;
      const c = next ?? clearOf(target, span);
      if (c !== null) mine.push(c);
      d = c ?? target;
    }
    out[k] = mine;
    for (const m of mine) { const q = at(m); placed.add({ x: q.x, y: q.y, tx: pc.t[q.i]![0], ty: pc.t[q.i]![1] }); }
  }
  return out;
}

/** the input of a ramp or a link as a deck takes it, and as the road under it is raised (densified line, top, ground) */
interface RampLine { p: XY[]; s: number[]; top: number[]; ground: number[] }

/**
 * The ramp on the road beyond a raised end of a bridge: the road climbs to the deck no steeper than RAMP_GRADE, between walls down to the ground,
 * and ends where it meets the ground (or where the road the tiles hold ends).
 */
function rampLine(road: XY[], top: number, ground: (x: number, y: number) => number): RampLine | null {
  const { p, s } = densify(roundLine(road), 4);
  const g = steadyGround(p.map(([x, y]) => ground(x, y)), s);
  const z: number[] = [];
  let last = p.length - 1;
  for (let i = 0; i < p.length; i++) {
    const v = top - RAMP_GRADE * s[i]!;
    if (v <= g[i]! + 0.05) { z.push(g[i]! + 0.05); last = i; break; }
    z.push(v);
  }
  const n = last + 1;
  if (n < 2) return null;
  // the foot, where the ramp meets the street, rounded (the deck end holds)
  const sn = s.slice(0, n), eased = easeCurves(z.slice(0, n), sn, 30).map((v, i) => Math.max(v, g[i]! + 0.05));
  return { p: p.slice(0, n), s: sn, top: eased, ground: g.slice(0, n) };
}

/**
 * The road between two raised bridge ends, from one deck to the other: each end comes down no steeper than RAMP_GRADE and the road between
 * rests on the ground where it reaches it. Where the two ramps would meet in the air the stretch is too short to come down: it runs straight
 * from one deck to the other (a viaduct mapped with a piece at ground level between).
 */
export function linkProfile(s: readonly number[], g: readonly number[], a: number, b: number): number[] {
  const len = s[s.length - 1]!;
  const straight = s.map((d) => a + ((b - a) * d) / (len || 1));
  // a short link over ground that lies a little lower (a cutting, a dip) runs straight from deck to deck: coming down into the dip and up again
  // would be two kinks for a metre or two
  const over = Math.max(...straight.map((z, i) => z - g[i]!));
  if (over <= LINK_STRAIGHT_M) return straight.map((z, i) => Math.max(z, g[i]! + 0.05));
  const v = s.map((d, i) => Math.max(a - RAMP_GRADE * d, b - RAMP_GRADE * (len - d), g[i]! + 0.05));
  const lands = s.some((d, i) => Math.max(a - RAMP_GRADE * d, b - RAMP_GRADE * (len - d)) <= g[i]! + 0.05);
  if (!lands) return straight.map((z, i) => Math.max(z, g[i]! + 0.05));
  // the corners where it comes down and goes up again rounded (the ends hold the decks' heights)
  return easeCurves(v, s, 40).map((z, i) => Math.max(z, g[i]! + 0.05));
}

function linkLine(road: XY[], a: number, b: number, ground: (x: number, y: number) => number): RampLine | null {
  const { p, s } = densify(roundLine(road), 4);
  if (p.length < 2) return null;
  const g = steadyGround(p.map(([x, y]) => ground(x, y)), s);
  return { p, s, top: linkProfile(s, g, a, b), ground: g };
}
