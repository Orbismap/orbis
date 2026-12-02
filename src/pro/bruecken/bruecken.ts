import * as THREE from 'three';
import type { ReadonlySignal } from '@preact/signals';
import type { Map as MlMap } from 'maplibre-gl';
import type { BridgeSample, RoadColours, RoadNetSample } from '../../ext/types';
import type { GeoFrame } from '../world3d/frame';
import type { Stage, StagePart } from '../world3d/stage';
import { exaggeration, groundAt } from '../world3d/terrain';
import { coveredByLandmark } from './covered';
import { buildDeck, buildPortal, densify, MERGE_GAP_M, palette, sideNormals, Soup, STEP_M, THICKNESS, type DeckMesh, type Palette, type XY } from './deck';
import { StableGround, tilesOfBox, webReader } from './ground';
import { roundLine, solveProfiles, steadyGround, type ProfilePiece } from './profile';
import { buildArrow, buildDashes, buildSteps, buildStreet, buildZebra, kerbNear, LiftIndex, PATH_TOP, ROAD_TOP, streetLine, type Lift } from './roads';

// The streets in 3D as one system: a deck (slab, kerbs and centre line, parapets, piers) on every bridge the base publishes
// (`features/bruecken3d/source.ts`), the streets at ground level as low slabs with their markings and the steps as stairs (`roads.ts`, from the
// network of the road markings), the road that leads up to a raised end of a bridge raised into its ramp, and a portal at the ground end of every
// tunnel (the tunnel itself runs under the terrain).
// All of it is ONE mesh in metres around one origin. The heights in the mesh are the real heights of the terrain model; the vertex shader
// multiplies them by the exaggeration of the moment, so the decks move with the terrain when the camera tilts, without a rebuild; without terrain
// it draws them over the flat map as high as they stand over their ground. The map's terrain is drawn from tiles of the camera's detail, so it
// lies a little higher or lower than the ground read here: the shader pulls every point towards the camera by a metre or two (the same pixels,
// a nearer depth), so the streets lie on the terrain instead of sinking into it.
// The ground comes from tiles of its own at a fixed zoom (`ground.ts`), not from the terrain the map has loaded at the moment (which changes with the
// camera): a build waits for the tiles under its bridges, and the same bridge always stands the same.
//
// The steps of a build: the lines rounded and sampled, the ground read steadily under them; the heights solved for every run of pieces that
// hang together (lowest layers first, so a deck over another clears it); decks side by side (one way per direction) joined into one; piers
// placed (in line across joined decks, clear of the roads and rivers under them); then the meshes.

const M_PER_DEG = 111_200;
/** a build that lacked an elevation tile tries again after this long (ms) */
const RETRY_MS = 8000;
/** a new origin when the map centre lies this far from the old one (m) */
const ORIGIN_RESET_M = 4000;
/** decks side by side are joined where their heights differ by less than this (m) */
const JOIN_STEP_M = 1.5;
/** a footway beside a road is joined to it over a gap up to this (m) */
const SIDEWALK_GAP_M = 16;
/** a parapet between two joined stretches shorter than this is left out (m) */
const PARAPET_RUN_M = 15;
/** how steep the ramp on the road beyond a raised end comes down (rise per metre) */
const RAMP_GRADE = 0.06;
/** a ramp is built where the end of the deck stands this high over the ground (m) */
const RAMP_FROM_M = 0.5;

/** road colours when the host gives none (tests) */
const DEFAULT_ROADS: Record<'dark' | 'light', RoadColours> = {
  dark: { asphalt: '#262a35', mark: '#c3c9d6', foot: '#3b4660', cycle: '#35505a', kerb: '#364058', bridgeKerb: '#56627f' },
  light: { asphalt: '#8b9099', mark: '#f8f6f2', foot: '#d8d2c8', cycle: '#a3c7b2', kerb: '#70757e', bridgeKerb: '#5f646d' },
};

/** how far every point is pulled towards the camera (m, and a share of its distance): the terrain drawn is that much off the ground read */
const PULL_M = 1.5;
const PULL_SHARE = 0.004;

interface HeightUniforms { uEx: { value: number }; uEye: { value: THREE.Vector3 } }
/** Heights by the exaggeration (or over the flat map, by the ground under each point: attribute `gnd`); `pull`: towards the camera, see above. */
function heightPatch(material: THREE.Material, u: HeightUniforms, pull: boolean) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uEx = u.uEx;
    shader.uniforms.uEye = u.uEye;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uEx;\nuniform vec3 uEye;\nattribute float gnd;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      transformed.z = uEx > 0.0 ? position.z * uEx : position.z - gnd;
      ${pull ? `{ vec3 toEye = uEye - transformed; float d = length(toEye); transformed += toEye * (min(0.5 * d, ${PULL_M.toFixed(2)} + ${PULL_SHARE} * d) / max(d, 0.001)); }` : ''}`);
  };
  material.customProgramCacheKey = () => (pull ? 'streets-height-pull' : 'streets-height');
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

export class BrueckenPart implements StagePart {
  readonly object = new THREE.Group();
  private mesh: THREE.Mesh;
  /** what the base published; `items` is what of it is drawn */
  private published: readonly BridgeSample[] = [];
  private items: readonly BridgeSample[] = [];
  /** [west, south, east, north] of the 3D landmark models in view: a bridge inside one is that model (Golden Gate), no deck is stood on it */
  private landmarks: readonly [number, number, number, number][] = [];
  private origin: [number, number] | null = null;
  private active = false;
  private matrix = new THREE.Matrix4();
  private triangles = 0;
  private piers = 0;
  private ramps = 0;
  private drawn = false;
  private dark = true;
  private stopDark?: () => void;
  private ground: StableGround;
  /** the newest rebuild: one that waited for tiles and finds a newer one gives up */
  private generation = 0;
  private height: HeightUniforms = { uEx: { value: 1 }, uEye: { value: new THREE.Vector3() } };
  private toLocal = new THREE.Matrix4();
  private eye = new THREE.Vector4();
  /** the streets of the view (the network of the road markings), null: none (only the bridges are built) */
  private net: RoadNetSample | null = null;
  private streets = 0;
  private stairs = 0;
  /** told after every build whether streets were built (the flat ones step aside then) */
  onStreets?: (built: boolean) => void;

  constructor(private map: MlMap, private stage: Stage, dark?: ReadonlySignal<boolean>, private roads: Readonly<Record<'dark' | 'light', RoadColours>> = DEFAULT_ROADS, elevationTiles = 'https://tiles.mapterhorn.com') {
    this.ground = new StableGround(webReader(elevationTiles));
    // the colours are stored at half their value (16 bits): the lit tops go over 1 (palette's TOP_GAIN), the material doubles them again
    const material = new THREE.MeshLambertMaterial({ color: new THREE.Color(2, 2, 2), vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    heightPatch(material, this.height, true);
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    heightPatch(depth, this.height, false);
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.mesh.customDepthMaterial = depth;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.object.add(this.mesh);
    this.object.visible = false;
    // the concrete is light on a light map and dark on a dark one, the asphalt that of the flat roads of either
    this.stopDark = dark?.subscribe((on) => {
      if (on === this.dark) return;
      this.dark = on;
      if (this.items.length || this.net) this.rebuild();
    });
  }

  /** The streets of the view (the first sample of the channel), or none. */
  feedRoads(net: RoadNetSample | null) {
    if (net === this.net) return;
    this.net = net && net.roads.length ? net : null;
    this.rebuild();
  }

  setActive(on: boolean) {
    if (on === this.active) return;
    this.active = on;
    this.object.visible = on;
    this.stage.wake();
  }

  feed(items: readonly BridgeSample[]) {
    this.published = items;
    this.apply();
  }

  /** The footprints of the landmark models: a landmark has priority over the bridge the map has at its place. */
  setLandmarks(bounds: readonly [number, number, number, number][]) {
    const same = bounds.length === this.landmarks.length && bounds.every((b, i) => b.every((v, k) => v === this.landmarks[i]![k]));
    if (same) return;
    this.landmarks = bounds;
    this.apply();
  }

  /** The bridges to draw: those of the base, minus the ones a landmark model stands in for (see covered.ts). */
  private apply() {
    const next = this.published.filter((b) => !coveredByLandmark(b, this.landmarks));
    if (next.length === this.items.length && next.every((b, i) => b === this.items[i])) return;
    this.items = next;
    this.rebuild();
  }

  /** All decks, ramps and portals into one geometry, standing on the ground: once the tiles under the bridges are there (the old mesh stays until then). */
  private rebuild() {
    const gen = ++this.generation;
    if (!this.items[0]?.line[0] && !this.net) { this.clearMesh(); this.onStreets?.(false); return; }
    const tiles = new Map<string, [number, number]>();
    const cover = (pts: readonly (readonly [number, number])[]) => {
      if (!pts.length) return;
      const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [x, y] of pts) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
      for (const t of tilesOfBox(box)) tiles.set(`${t[0]}/${t[1]}`, [t[0], t[1]]);
    };
    for (const b of this.items) cover([...b.line, ...(b.approach[0] ?? []), ...(b.approach[1] ?? [])]);
    if (this.net) cover(this.net.roads.flatMap((r) => [r.line[0]!, r.line[r.line.length - 1]!]));
    const need = [...tiles.values()];
    const done = () => { this.build(); this.ground.trim(need); };
    const missing = need.filter(([x, y]) => !this.ground.has(x, y));
    if (!missing.length) { done(); return; }
    void this.ground.load(missing).then(
      () => { if (gen === this.generation) done(); },
      // a tile could not be read (offline, server error): built with the terrain the map has for those places, and tried again a little later
      () => {
        if (gen !== this.generation) return;
        done();
        setTimeout(() => { if (gen === this.generation) this.rebuild(); }, RETRY_MS);
      },
    );
  }

  private build() {
    const c = this.map.getCenter();
    if (!this.origin || Math.hypot((c.lng - this.origin[0]) * Math.cos((c.lat * Math.PI) / 180), c.lat - this.origin[1]) * M_PER_DEG > ORIGIN_RESET_M) this.origin = [c.lng, c.lat];
    const [lng0, lat0] = this.origin;
    const kx = M_PER_DEG * Math.cos((lat0 * Math.PI) / 180);
    const toLocal = (p: readonly [number, number]): XY => [(p[0] - lng0) * kx, (p[1] - lat0) * M_PER_DEG];
    const ground = (x: number, y: number) => {
      const [lng, lat] = [lng0 + x / kx, lat0 + y / M_PER_DEG];
      return this.ground.at(lng, lat) ?? groundAt(this.map, lng, lat);
    };
    const pal = palette(this.roads[this.dark ? 'dark' : 'light'], this.dark);
    const parts: { pos: Float32Array; col: Float32Array; nor: Float32Array }[] = [];
    this.piers = 0;
    this.ramps = 0;

    const pieces = this.items.filter((b) => !b.tunnel).map((b) => this.sample(b, toLocal, ground));
    this.solve(pieces);
    joinSideBySide(pieces);
    const stations = placePiers(pieces);

    // the steps of the street network: a bridge end they start at is reached by them, not by a ramp
    const steps = (this.net?.roads ?? []).filter((r) => r.cls === 'steps' && !r.bridge && r.line.length >= 2).map((r) => r.line.map(toLocal));
    const stepsFrom = (at: XY, toward: XY) => steps.some((l) => ([[l[0]!, l[1]!], [l[l.length - 1]!, l[l.length - 2]!]] as [XY, XY][]).some(([e, next]) => {
      if (Math.hypot(e[0] - at[0], e[1] - at[1]) > 2.5) return false;
      const [ux, uy] = [next[0] - e[0], next[1] - e[1]], [vx, vy] = [toward[0] - at[0], toward[1] - at[1]];
      return (ux * vx + uy * vy) / ((Math.hypot(ux, uy) * Math.hypot(vx, vy)) || 1) > 0.5;
    }));

    // the grounded ends of the decks, where a ramp that runs on to one becomes a link between the two
    const ends = pieces.flatMap((pc) => ([0, 1] as const).filter((e) => pc.b.grounded[e]).map((e) => ({ pc, e, at: pc.p[e === 0 ? 0 : pc.p.length - 1]! })));
    const linked = new Set<string>();
    /** the ramps (and links): the road under each is raised into it; one no street took is built as a piece of its own */
    const ramps: { lift: Lift; build: () => DeckMesh | null }[] = [];

    pieces.forEach((pc, k) => {
      const { b } = pc;
      const deck = buildDeck({ p: pc.p, s: pc.s, top: pc.z, ground: pc.ground, width: b.widthM, kind: b.kind, mid: b.mid, left: pc.left, right: pc.right, wallL: pc.wallL, wallR: pc.wallR, piers: stations[k], pierKind: b.kind === 'path' && (pc.wallL.some((w) => !w) || pc.wallR.some((w) => !w)) ? 'road' : b.kind, pal });
      if (deck) { parts.push(deck); this.piers += deck.piers; }
      // the ramp on the road beyond each raised end that meets the ground
      for (const end of [0, 1] as const) {
        const i = end === 0 ? 0 : pc.p.length - 1;
        const rise = pc.z[i]! - pc.ground[i]!;
        const road = b.approach[end];
        if (!b.grounded[end] || !road || road.length < 2) continue;
        const local = road.map(toLocal);
        if (stepsFrom(local[0]!, local[1]!)) continue;
        const far = local[local.length - 1]!;
        const other = ends.find((o) => o.pc !== pc && Math.hypot(o.at[0] - far[0], o.at[1] - far[1]) < 1);
        if (other) {
          // two bridges with a short stretch of road between: one link from deck to deck (both ramps would end in the air over each other)
          const j = other.e === 0 ? 0 : other.pc.p.length - 1;
          const key = [`${b.id}:${end}`, `${other.pc.b.id}:${other.e}`].sort().join('|');
          if (linked.has(key) || Math.max(rise, other.pc.z[j]! - other.pc.ground[j]!) < RAMP_FROM_M) continue;
          linked.add(key);
          const line = linkLine(local, pc.z[i]!, other.pc.z[j]!, ground);
          if (line) ramps.push({ lift: { p: line.p, z: line.top, half: b.widthM / 2 }, build: () => buildDeck({ ...line, width: b.widthM, kind: b.kind, mid: b.mid, solid: true, pal }) });
          continue;
        }
        if (rise < RAMP_FROM_M) continue;
        const line = rampLine(local, pc.z[i]!, ground);
        if (line) ramps.push({ lift: { p: line.p, z: line.top, half: b.widthM / 2 }, build: () => buildDeck({ ...line, width: b.widthM, kind: b.kind, mid: b.mid, solid: true, pal }) });
      }
    });

    const lifts = new LiftIndex(ramps.map((r) => r.lift));
    this.streets = 0;
    this.stairs = 0;
    if (this.net) parts.push(this.buildStreets(this.net, pieces, lifts, toLocal, ground, pal));
    ramps.forEach((r, k) => {
      if (lifts.used.has(k)) return;
      const m = r.build();
      if (m) { parts.push(m); this.ramps++; }
    });

    for (const b of this.items) {
      if (!b.tunnel) continue;
      const pts = b.line.map(toLocal);
      // the way out of the ground: the heading at each end that comes up, pointing into the tunnel
      const ends: [number, number][] = [[0, 1], [pts.length - 1, pts.length - 2]];
      ends.forEach(([at, next], k) => {
        if (!b.portals[k]) return;
        const [p, q] = [pts[at]!, pts[next]!];
        const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (l < 0.1) return;
        parts.push(buildPortal({ at: p, into: [(q[0] - p[0]) / l, (q[1] - p[1]) / l], width: b.widthM, kind: b.kind, ground: ground(p[0], p[1]), pal }));
      });
    }

    let floats = 0;
    for (const p of parts) floats += p.pos.length;
    const pos = new Float32Array(floats), col = new Uint16Array(floats), nor = new Int8Array(floats), gnd = new Float32Array(floats / 3);
    let at = 0;
    for (const p of parts) {
      pos.set(p.pos, at);
      for (let k = 0; k < p.pos.length; k++) {
        col[at + k] = Math.round(Math.min(1, Math.max(0, p.col[k]! / 2)) * 65535);
        nor[at + k] = Math.round(Math.max(-1, Math.min(1, p.nor[k]!)) * 127);
      }
      at += p.pos.length;
    }
    // the ground under every point, for the flat map (no terrain): there everything stands as high as it is over its ground
    for (let v = 0; v < gnd.length; v++) gnd[v] = ground(pos[v * 3]!, pos[v * 3 + 1]!);
    this.mesh.geometry.dispose();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3, true));
    g.setAttribute('gnd', new THREE.BufferAttribute(gnd, 1));
    this.mesh.geometry = g;
    this.triangles = floats / 9;
    this.stage.wake();
    this.onStreets?.(this.streets > 0);
  }

  /**
   * The streets at ground level, their markings and the steps, as one piece: each street stands on the ground (raised where a ramp runs along it),
   * its kerb turns into the bridge's near a deck end, and the steps run from the ground (or a deck end) to the ground (or a deck end).
   */
  private buildStreets(net: RoadNetSample, pieces: readonly Piece[], lifts: LiftIndex, toLocal: (p: readonly [number, number]) => XY, ground: (x: number, y: number) => number, pal: Palette): DeckMesh {
    const out = new Soup();
    const deckEnds = new Grid<{ x: number; y: number; z: number }>(30);
    for (const pc of pieces) for (const i of [0, pc.p.length - 1]) deckEnds.add({ x: pc.p[i]![0], y: pc.p[i]![1], z: pc.z[i]! });
    const nearestEnd = (x: number, y: number, r: number) => {
      let best: { d: number; z: number } | undefined;
      for (const e of deckEnds.near(x, y, r)) { const d = Math.hypot(e.x - x, e.y - y); if (!best || d < best.d) best = { d, z: e.z }; }
      return best;
    };
    const topAt = (x: number, y: number, tx: number, ty: number, base: number, mark = false) => Math.max(ground(x, y) + base, lifts.at(x, y, tx, ty, mark) ?? -Infinity);
    for (const r of net.roads) {
      if (r.bridge || r.line.length < 2) continue;
      const line = r.line.map(toLocal);
      if (r.cls === 'steps') {
        // a flight of steps from end to end: up to a deck end it reaches (a footbridge's), else from the ground to the ground
        const endTop = (e: XY, next: XY) => {
          const deck = nearestEnd(e[0], e[1], 3);
          if (deck) return deck.z;
          const l = Math.hypot(next[0] - e[0], next[1] - e[1]) || 1;
          return topAt(e[0], e[1], (next[0] - e[0]) / l, (next[1] - e[1]) / l, PATH_TOP);
        };
        const n = line.length;
        this.stairs += buildSteps(out, line, endTop(line[0]!, line[1]!), endTop(line[n - 1]!, line[n - 2]!), ground, r.width, pal) > 0 ? 1 : 0;
        continue;
      }
      const { p, t } = streetLine(line);
      const g = p.map(([x, y]) => ground(x, y));
      const base = r.path ? PATH_TOP : ROAD_TOP;
      const top = p.map(([x, y], i) => Math.max(g[i]! + base, lifts.at(x, y, t[i]![0], t[i]![1], true) ?? -Infinity));
      const surface = r.cls === 'cycle' ? pal.cycle : r.path ? pal.path : pal.road;
      const kerbRgb = r.path ? undefined : p.map(([x, y], i) => (top[i]! - g[i]! > 0.5 ? pal.kerb : kerbNear(pal, nearestEnd(x, y, 20)?.d ?? Infinity)));
      buildStreet(out, { p, top, ground: g, half: r.width / 2, kerb: !r.path, surface, kerbRgb }, pal);
      this.streets++;
    }
    const roadTop = (x: number, y: number, tx: number, ty: number) => topAt(x, y, tx, ty, ROAD_TOP);
    for (const m of net.marks) if (!m.bridge && m.line.length >= 2) buildDashes(out, m.line.map(toLocal), m.mid, roadTop, pal);
    for (const a of net.arrows) {
      if (a.bridge) continue;
      const at = toLocal(a.at), rot = (a.rot * Math.PI) / 180;
      buildArrow(out, at, a.rot, roadTop(at[0], at[1], Math.sin(rot), Math.cos(rot)), pal);
    }
    for (const zb of net.zebras) {
      if (zb.bridge || !zb.stripes.length) continue;
      const stripes = zb.stripes.map((q) => q.map(toLocal));
      const q = stripes[Math.floor(stripes.length / 2)]!;
      const cx = q.reduce((v, c) => v + c[0], 0) / q.length, cy = q.reduce((v, c) => v + c[1], 0) / q.length;
      // the stripes run along the road: their long side is its heading
      const [a, b, c] = [q[0]!, q[1]!, q[2]!];
      const [ux, uy] = Math.hypot(b[0] - a[0], b[1] - a[1]) > Math.hypot(c[0] - b[0], c[1] - b[1]) ? [b[0] - a[0], b[1] - a[1]] : [c[0] - b[0], c[1] - b[1]];
      const l = Math.hypot(ux, uy) || 1;
      buildZebra(out, stripes, roadTop(cx, cy, ux / l, uy / l), pal);
    }
    return { pos: new Float32Array(out.pos), col: new Float32Array(out.col), nor: new Float32Array(out.nor), piers: 0 };
  }

  /** a bridge's line rounded, sampled and stood on the ground (read steadily: a tree or a stray pixel of the terrain does not lift it) */
  private sample(b: BridgeSample, toLocal: (p: readonly [number, number]) => XY, ground: (x: number, y: number) => number): Piece {
    const { p, s } = densify(roundLine(b.line.map(toLocal)));
    const g = steadyGround(p.map(([x, y]) => ground(x, y)), s);
    const nm = sideNormals(p);
    const n = nm.map(([x, y]) => { const l = Math.hypot(x, y) || 1; return [x / l, y / l] as XY; });
    const half = b.widthM / 2;
    return {
      b, p, s, ground: g, n, t: n.map(([x, y]) => [y, -x] as XY), half, thick: THICKNESS[b.kind], z: [],
      // the half widths along the miter normals of deck.ts: a corner is as wide as a straight
      left: nm.map(([x, y]) => half / (Math.hypot(x, y) || 1)), right: nm.map(([x, y]) => half / (Math.hypot(x, y) || 1)),
      wallL: p.map(() => true), wallR: p.map(() => true),
    };
  }

  /** The heights of all decks: run by run (pieces that meet end to end), the lowest layers first, so a deck over another clears it. */
  private solve(pieces: Piece[]) {
    const index = new Map(pieces.map((pc, k) => [pc.b.id, k]));
    const parent = pieces.map((_, k) => k);
    const find = (k: number): number => { while (parent[k] !== k) { parent[k] = parent[parent[k]!]!; k = parent[k]!; } return k; };
    pieces.forEach((pc, k) => { for (const j of pc.b.joins.flat()) { const o = index.get(j.id); if (o !== undefined) { const [a, b] = [find(k), find(o)]; if (a !== b) parent[a] = b; } } });
    const runs = new Map<number, number[]>();
    pieces.forEach((_, k) => { const r = find(k); (runs.get(r) ?? runs.set(r, []).get(r)!).push(k); });
    const order = [...runs.values()].sort((a, b) => Math.max(...a.map((k) => pieces[k]!.b.layer)) - Math.max(...b.map((k) => pieces[k]!.b.layer)));
    const solved = new Grid<DeckPoint>(30);
    for (const run of order) {
      const input: ProfilePiece[] = run.map((k) => {
        const pc = pieces[k]!;
        return {
          id: pc.b.id, kind: pc.b.kind, thick: pc.thick, p: pc.p, s: pc.s, ground: pc.ground, needs: pc.b.needs, grounded: pc.b.grounded, joins: pc.b.joins,
          below: (i) => {
            const [x, y] = pc.p[i]!;
            let top: number | undefined;
            for (const o of solved.near(x, y, pc.half + 16)) {
              if (o.layer >= pc.b.layer || Math.hypot(o.x - x, o.y - y) > pc.half + o.half) continue;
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
    }    alignCompanions(pieces);
  }

  private clearMesh() {
    this.origin = null;
    this.streets = 0;
    this.stairs = 0;
    this.triangles = 0;
    this.piers = 0;
    this.ramps = 0;
    this.mesh.geometry.dispose();
    this.mesh.geometry = new THREE.BufferGeometry();
  }

  update(frame: GeoFrame): boolean {
    this.drawn = false;
    if (!this.active || !this.origin || !this.triangles) return false;
    const [lng, lat] = this.origin;
    if (frame.occluded(lng, lat, 0)) { this.mesh.visible = false; return false; }
    this.mesh.visible = true;
    this.height.uEx.value = exaggeration(this.map);
    frame.place(this.matrix, lng + 360 * Math.round((this.map.getCenter().lng - lng) / 360), lat, 0);
    // the camera in the mesh's own metres: the point that projects to w = 0
    this.toLocal.multiplyMatrices(frame.proj, this.matrix).invert();
    this.eye.set(0, 0, 1, 0).applyMatrix4(this.toLocal);
    if (Math.abs(this.eye.w) > 1e-12) this.height.uEye.value.set(this.eye.x / this.eye.w, this.eye.y / this.eye.w, this.eye.z / this.eye.w);
    this.mesh.matrix.copy(this.matrix);
    this.mesh.matrixWorldNeedsUpdate = true;
    this.drawn = true;
    return false;
  }

  stats() {
    return { bridges: this.items.filter((b) => !b.tunnel).length, tunnels: this.items.filter((b) => b.tunnel).length, bridgeTriangles: this.triangles, bridgePiers: this.piers, bridgeRamps: this.ramps, bridgesDrawn: this.drawn ? this.items.length : 0, streets: this.streets, stairs: this.stairs };
  }

  dispose() {
    this.stopDark?.();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** a footway within this of a road runs along it (m) */
const COMPANION_M = 22;
/** over this much of its length (share) it must run along a road to be taken as its sidewalk */
const COMPANION_SHARE = 0.5;
/** where a sidewalk leaves its road, the height it took from it fades out over this long (m) */
const COMPANION_FADE_M = 60;

/**
 * A footway or cycle way that runs along a road of the same layer is its sidewalk: it is as high as the road, not on a profile of its own (it
 * would climb faster, and stand some 40 m over the road at the foot of a long bridge). Where it leaves the road, the height it took fades into
 * its own over COMPANION_FADE_M. Heights are those of the road's top.
 */
export function alignCompanions(pieces: Piece[]) {
  const roads = new Grid<{ x: number; y: number; z: number; layer: number }>(30);
  let any = false;
  for (const pc of pieces) {
    if (pc.b.kind !== 'road') continue;
    any = true;
    pc.p.forEach(([x, y], i) => roads.add({ x, y, z: pc.z[i]!, layer: pc.b.layer }));
  }
  if (!any) return;
  for (const pc of pieces) {
    if (pc.b.kind !== 'path') continue;
    const n = pc.p.length;
    const delta: (number | null)[] = pc.p.map(([x, y], i) => {
      let best: { d: number; z: number } | null = null;
      for (const o of roads.near(x, y, COMPANION_M)) {
        if (o.layer !== pc.b.layer) continue;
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
 * take the higher height there, and the parapet between them gives way to a median barrier. Railways join railways only.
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
  clearOverlaps(pieces);
  pieces.forEach((pc) => {
    // a short stretch of parapet between two joined ones is a stub: left out
    for (const wall of [pc.wallL, pc.wallR]) {
      let i = 0;
      while (i < wall.length) {
        if (!wall[i]) { i++; continue; }
        let j = i;
        while (j < wall.length && wall[j]) j++;
        const bounded = i > 0 && j < wall.length;
        if (bounded && pc.s[j - 1]! - pc.s[i]! < PARAPET_RUN_M) for (let k2 = i; k2 < j; k2++) wall[k2] = false;
        i = j;
      }
    }
  });
}

/** a parapet this far inside another deck's edge stands on that deck (m) */
const ON_DECK_M = 0.3;
/** a deck that lies on a wider one sinks this far under its surface, so that the two do not flicker through each other (m) */
const UNDER_M = 0.04;

/**
 * Where two decks overlap at one height (one forks off another or merges into it, two cross at a junction), the parapet of one that stands on the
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
  return { p: p.slice(0, n), s: s.slice(0, n), top: z.slice(0, n), ground: g.slice(0, n) };
}

/**
 * The road between two raised bridge ends, from one deck to the other: each end comes down no steeper than RAMP_GRADE and the road between
 * rests on the ground where it reaches it. Where the two ramps would meet in the air the stretch is too short to come down: it runs straight
 * from one deck to the other (a viaduct mapped with a piece at ground level between).
 */
export function linkProfile(s: readonly number[], g: readonly number[], a: number, b: number): number[] {
  const len = s[s.length - 1]!;
  const v = s.map((d, i) => Math.max(a - RAMP_GRADE * d, b - RAMP_GRADE * (len - d), g[i]! + 0.05));
  const lands = s.some((d, i) => Math.max(a - RAMP_GRADE * d, b - RAMP_GRADE * (len - d)) <= g[i]! + 0.05);
  return lands ? v : s.map((d, i) => Math.max(a + ((b - a) * d) / (len || 1), g[i]! + 0.05));
}

function linkLine(road: XY[], a: number, b: number, ground: (x: number, y: number) => number): RampLine | null {
  const { p, s } = densify(roundLine(road), 4);
  if (p.length < 2) return null;
  const g = steadyGround(p.map(([x, y]) => ground(x, y)), s);
  return { p, s, top: linkProfile(s, g, a, b), ground: g };
}
