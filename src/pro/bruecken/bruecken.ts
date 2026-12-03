import * as THREE from 'three';
import type { ReadonlySignal } from '@preact/signals';
import type { Map as MlMap } from 'maplibre-gl';
import type { BridgeSample, DeckLines, RoadColours, RoadNetSample, TerrainShaping } from '../../ext/types';
import type { GeoFrame } from '../world3d/frame';
import type { Stage, StagePart } from '../world3d/stage';
import { exaggeration } from '../world3d/terrain';
import { coveredByLandmark } from './covered';
import { palette } from './deck';
import { sceneRunner, type SceneReply, type SceneRequest } from './runner';
import { M_PER_DEG, type SceneMesh, type SceneStats } from './scene';

export { alignCompanions, clearOverlaps, joinSideBySide, linkProfile, pierSpacing, placePiers, type Piece } from './scene';

// The bridges in 3D on Orbis Pro's stage: the VOLUMES of the decks the base publishes (`features/bruecken3d/source.ts`) (slab, parapets, piers, abutments), the
// walls of the ramps up to them, the steps and the tunnel portals. What is a line is drawn by MapLibre: the road, kerb, footway and centre line of
// every deck and ramp as lines with a height profile (`lines.ts`, handed to the base with `host.deckLines`), the streets at ground level on the terrain
// shaped by the builds (`ShapeGroup`). What is built is worked out in scene.ts, in a worker (`scene.worker.ts`): the main thread only hands over the
// lines and puts the finished arrays on the GPU, so a big city does not stop the map. The old meshes stay until the new ones are there.
// Two meshes in metres around one origin: what casts shadows (decks, piers, ramp walls, portals) and the steps (they lie on the ground, cast none).
// The heights in the mesh are the real heights of the terrain model; the vertex shader multiplies them by the exaggeration of the moment, so
// the decks move with the terrain when the camera tilts, without a rebuild; without terrain it draws them over the flat map as high as they
// stand over their ground. The stage draws in the depth range MapLibre keeps for its 3D layers (`Stage.render`), the volumes need no pull towards
// the camera any more; only the steps, which lie on the terrain drawn at the camera's detail (a metre or two off the ground read here, `ground.ts`),
// are pulled by a metre or two (the same pixels, a nearer depth) until their dashes are lines of the map too (docs/BRUECKEN-PLAN.md, Phase 4b).

/** a build that lacked an elevation tile tries again after this long (ms) */
const RETRY_MS = 8000;
/** a new origin when the map centre lies this far from the old one (m) */
const ORIGIN_RESET_M = 4000;
/** changes that come close together are built once (ms) */
const SETTLE_MS = 120;

/** road colours when the host gives none (tests) */
const DEFAULT_ROADS: Record<'dark' | 'light', RoadColours> = {
  dark: { asphalt: '#262a35', mark: '#c3c9d6', foot: '#3b4660', cycle: '#35505a', kerb: '#364058', bridgeKerb: '#56627f' },
  light: { asphalt: '#8b9099', mark: '#f8f6f2', foot: '#d8d2c8', cycle: '#a3c7b2', kerb: '#70757e', bridgeKerb: '#5f646d' },
};

/** how far the steps are pulled towards the camera (m, and a share of its distance): the terrain drawn is that much off the ground read */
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

/** [west, south, east, north] of a line, some 60 m wider on every side (the ramps and cuttings reach beyond the line) */
function bounds(line: readonly (readonly [number, number])[]): [number, number, number, number] {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of line) { w = Math.min(w, x); s = Math.min(s, y); e = Math.max(e, x); n = Math.max(n, y); }
  return [w - 0.0009, s - 0.0006, e + 0.0009, n + 0.0006];
}

export class BrueckenPart implements StagePart {
  readonly object = new THREE.Group();
  /** decks, piers, ramp walls, portals (cast shadows) and the steps (cast none) */
  private structures: THREE.Mesh;
  private streetsMesh: THREE.Mesh;
  /** what the base published; `items` is what of it is drawn */
  private published: readonly BridgeSample[] = [];
  private items: readonly BridgeSample[] = [];
  /** [west, south, east, north] of the 3D landmark models in view: a bridge inside one is that model (Golden Gate), no deck is stood on it */
  private landmarks: readonly [number, number, number, number][] = [];
  /** the origin of the meshes drawn, and of the build on its way */
  private origin: [number, number] | null = null;
  private building: [number, number] | null = null;
  private active = false;
  private matrix = new THREE.Matrix4();
  private triangles = 0;
  private drawn = false;
  private dark = true;
  private stopDark?: () => void;
  /** the claim on the terrain shaping while this part is active (the map's elevation tiles are shaped by what the builds solve; the solver itself reads the raw tiles of `elevationTiles`, never those) */
  private releaseShaping: (() => void) | null = null;
  /** the newest request: an answer for an older one is dropped */
  private generation = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private height: HeightUniforms = { uEx: { value: 1 }, uEye: { value: new THREE.Vector3() } };
  private toLocal = new THREE.Matrix4();
  private eye = new THREE.Vector4();
  /** the streets of the view (the network of the road markings): the steps in it are built; null: none */
  private net: RoadNetSample | null = null;
  private last: Partial<SceneStats> = {};
  private builds = 0;
  private worker: Worker | null = null;
  private inline: ((req: SceneRequest) => Promise<SceneReply | null>) | null = null;
  /** told after every build whether steps were built (the flat dashes of the steps step aside then) */
  onSteps?: (built: boolean) => void;

  constructor(private map: MlMap, private stage: Stage, dark?: ReadonlySignal<boolean>, private roads: Readonly<Record<'dark' | 'light', RoadColours>> = DEFAULT_ROADS, private elevationTiles = 'https://tiles.mapterhorn.com', private shaping?: TerrainShaping, private deck?: { set(lines: DeckLines | null): void }) {
    // the colours are stored at half their value (16 bits): the lit tops go over 1 (palette's TOP_GAIN), the material doubles them again
    const lambert = (pull: boolean) => {
      const m = new THREE.MeshLambertMaterial({ color: new THREE.Color(2, 2, 2), vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
      heightPatch(m, this.height, pull);
      return m;
    };
    const material = lambert(false), stepsMaterial = lambert(true);
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    heightPatch(depth, this.height, false);
    const mesh = (cast: boolean) => {
      const m = new THREE.Mesh(new THREE.BufferGeometry(), cast ? material : stepsMaterial);
      m.customDepthMaterial = depth;
      m.matrixAutoUpdate = false;
      m.frustumCulled = false;
      m.castShadow = cast;
      m.receiveShadow = true;
      this.object.add(m);
      return m;
    };
    this.structures = mesh(true);
    this.streetsMesh = mesh(false);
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
    if (on && !this.releaseShaping) this.releaseShaping = this.shaping?.claim() ?? null;
    else if (!on && this.releaseShaping) { this.releaseShaping(); this.releaseShaping = null; this.shaping?.expect(null); }
    if (!on) this.deck?.set(null);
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

  /** A new build, once the changes that come together have come (bridges and streets usually arrive one after the other). */
  private rebuild() {
    // the terrain tiles of the places being solved wait a moment for their shapes
    this.shaping?.expect(this.items.length ? this.items.map((b) => bounds(b.line)) : null);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.request(), SETTLE_MS);
  }

  private request() {
    this.timer = undefined;
    const gen = ++this.generation;
    if (!this.items[0]?.line[0] && !this.net) { this.clearMesh(); this.shaping?.expect(null); this.deck?.set(null); this.onSteps?.(false); return; }
    const c = this.map.getCenter();
    const base = this.building ?? this.origin;
    this.building = !base || Math.hypot((c.lng - base[0]) * Math.cos((c.lat * Math.PI) / 180), c.lat - base[1]) * M_PER_DEG > ORIGIN_RESET_M ? [c.lng, c.lat] : base;
    const req: SceneRequest = { gen, input: { items: this.items, net: this.net, origin: this.building, pal: palette(this.roads[this.dark ? 'dark' : 'light'], this.dark) } };
    if (!this.worker && !this.inline) {
      try {
        if (typeof Worker === 'undefined') throw new Error('no workers');
        this.worker = new Worker(new URL('./scene.worker.ts', import.meta.url), { type: 'module' });
        this.worker.onmessage = (e: MessageEvent<SceneReply>) => this.receive(e.data);
        // a worker that fails (an error in a build) is replaced by a build here
        this.worker.onerror = () => { this.worker?.terminate(); this.worker = null; this.inline = sceneRunner(this.elevationTiles); };
      } catch {
        this.inline = sceneRunner(this.elevationTiles);
      }
    }
    if (this.worker) this.worker.postMessage({ tiles: this.elevationTiles, req });
    else void this.inline!(req).then((r) => { if (r) this.receive(r); });
  }

  private receive(reply: SceneReply) {
    if (reply.gen !== this.generation) return;
    const { scene } = reply;
    this.origin = reply.gen === this.generation ? this.building : this.origin;
    this.put(this.structures, scene.structures);
    this.put(this.streetsMesh, scene.streets);
    this.triangles = (scene.structures.pos.length + scene.streets.pos.length) / 9;
    this.last = scene.stats;
    this.builds++;
    // a build that lacked ground does not shape the terrain (its heights are not kept either); the next one does
    if (reply.retry) this.shaping?.expect(null); else this.shaping?.set(scene.shapes);
    this.stage.wake();
    // the lines of the decks go to the map with the volumes (a build that lacked ground is not given: its heights are not kept either)
    if (!reply.retry) this.deck?.set(scene.lines.lines.length ? scene.lines : null);
    this.onSteps?.(scene.stats.stairs > 0);
    if (reply.retry) setTimeout(() => { if (reply.gen === this.generation) this.rebuild(); }, RETRY_MS);
  }

  private put(mesh: THREE.Mesh, m: SceneMesh) {
    mesh.geometry.dispose();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(m.col, 3, true));
    g.setAttribute('normal', new THREE.BufferAttribute(m.nor, 3, true));
    g.setAttribute('gnd', new THREE.BufferAttribute(m.gnd, 1));
    mesh.geometry = g;
  }

  private clearMesh() {
    this.origin = null;
    this.building = null;
    this.triangles = 0;
    this.last = {};
    for (const m of [this.structures, this.streetsMesh]) { m.geometry.dispose(); m.geometry = new THREE.BufferGeometry(); }
  }

  update(frame: GeoFrame): boolean {
    this.drawn = false;
    if (!this.active || !this.origin || !this.triangles) return false;
    const [lng, lat] = this.origin;
    const hide = frame.occluded(lng, lat, 0);
    this.structures.visible = this.streetsMesh.visible = !hide;
    if (hide) return false;
    this.height.uEx.value = exaggeration(this.map);
    frame.place(this.matrix, lng + 360 * Math.round((this.map.getCenter().lng - lng) / 360), lat, 0);
    // the camera in the mesh's own metres: the point that projects to w = 0
    this.toLocal.multiplyMatrices(frame.proj, this.matrix).invert();
    this.eye.set(0, 0, 1, 0).applyMatrix4(this.toLocal);
    if (Math.abs(this.eye.w) > 1e-12) this.height.uEye.value.set(this.eye.x / this.eye.w, this.eye.y / this.eye.w, this.eye.z / this.eye.w);
    for (const m of [this.structures, this.streetsMesh]) { m.matrix.copy(this.matrix); m.matrixWorldNeedsUpdate = true; }
    this.drawn = true;
    return false;
  }

  stats() {
    const l = this.last;
    return {
      bridges: this.items.filter((b) => !b.tunnel).length, tunnels: this.items.filter((b) => b.tunnel).length, bridgeTriangles: this.triangles,
      bridgePiers: l.piers ?? 0, bridgeRamps: l.ramps ?? 0, bridgesDrawn: this.drawn ? this.items.length : 0, streets: l.lines ?? 0, stairs: l.stairs ?? 0,
      builds: this.builds, msBridges: l.msBridges ?? 0, msStreets: l.msStreets ?? 0, msAssemble: l.msAssemble ?? 0, msTotal: l.msTotal ?? 0,
    };
  }

  dispose() {
    this.stopDark?.();
    clearTimeout(this.timer);
    this.releaseShaping?.();
    this.releaseShaping = null;
    this.deck?.set(null);
    this.worker?.terminate();
    for (const m of [this.structures, this.streetsMesh]) m.geometry.dispose();
    for (const m of [this.structures, this.streetsMesh]) (m.material as THREE.Material).dispose();
  }
}
