import * as THREE from 'three';
import type { Map as MlMap } from 'maplibre-gl';
import type { BridgeSample } from '../../ext/types';
import type { GeoFrame } from '../world3d/frame';
import type { Stage, StagePart } from '../world3d/stage';
import { exaggeration, groundAt, idleThrottle } from '../world3d/terrain';
import { coveredByLandmark } from './covered';
import { buildDeck, buildPortal, type XY } from './deck';
import { solveLevels } from './levels';

// 3D bridges and tunnels: a deck (slab, centre line, parapets, piers) on every bridge the base publishes (`features/bruecken3d/source.ts`), a portal
// at the ground end of every tunnel (the tunnel itself runs under the terrain). All of it is ONE mesh in
// metres around one origin. The heights in the mesh are the real heights of the terrain model; the vertex shader multiplies them by the
// exaggeration of the moment, so the decks move with the terrain when the camera tilts, without a rebuild. When elevation tiles arrive
// after the bridges (or a finer one replaces a coarse one), the idle handler rebuilds.

const M_PER_DEG = 111_200;
/** the ground under a bridge counts as changed from this much (m) */
const TERRAIN_STEP_M = 0.75;
/** the stage lights (ambient 1 + sun) show a flat top at ~0.68 of its colour; same lift as the buildings */
const LOOK_GAIN = 2.1;
/** a new origin when the map centre lies this far from the old one (m) */
const ORIGIN_RESET_M = 4000;

interface HeightUniforms { uEx: { value: number } }
function heightPatch(material: THREE.Material, u: HeightUniforms) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uEx = u.uEx;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uEx;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n      transformed.z = position.z * uEx;');
  };
  material.customProgramCacheKey = () => 'bridges-height';
}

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
  private drawn = false;
  /** ground height of every bridge's ends when it was built: a change means the terrain moved */
  private probes: { lng: number; lat: number; z: number }[] = [];
  private height: HeightUniforms = { uEx: { value: 1 } };

  constructor(private map: MlMap, private stage: Stage) {
    const material = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    heightPatch(material, this.height);
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    heightPatch(depth, this.height);
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.mesh.customDepthMaterial = depth;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.object.add(this.mesh);
    this.object.visible = false;
  }

  setActive(on: boolean) {
    if (on === this.active) return;
    this.active = on;
    this.object.visible = on;
    if (on) this.map.on('idle', this.onIdle);
    else this.map.off('idle', this.onIdle);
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

  /** All decks into one geometry, standing on the terrain as it is now. */
  private rebuild() {
    const first = this.items[0]?.line[0];
    if (!first) { this.clearMesh(); return; }
    const c = this.map.getCenter();
    if (!this.origin || Math.hypot((c.lng - this.origin[0]) * Math.cos((c.lat * Math.PI) / 180), c.lat - this.origin[1]) * M_PER_DEG > ORIGIN_RESET_M) this.origin = [c.lng, c.lat];
    const [lng0, lat0] = this.origin;
    const kx = M_PER_DEG * Math.cos((lat0 * Math.PI) / 180);
    const toLocal = (p: readonly [number, number]): XY => [(p[0] - lng0) * kx, (p[1] - lat0) * M_PER_DEG];
    const ground = (x: number, y: number) => groundAt(this.map, lng0 + x / kx, lat0 + y / M_PER_DEG);
    const parts: { pos: Float32Array; col: Float32Array; nor: Float32Array; piers?: number }[] = [];
    this.probes = [];
    this.piers = 0;
    // a long bridge is mapped in several pieces: the heights of their ends are worked out for the run as a whole
    const bridges = this.items.filter((b) => !b.tunnel);
    const levels = solveLevels(bridges.map((b) => {
      const [a, z] = [b.line[0]!, b.line[b.line.length - 1]!];
      const pts = b.line.map(toLocal);
      let length = 0;
      for (let i = 1; i < pts.length; i++) length += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
      return { id: b.id, length, grounded: b.grounded, joins: b.joins, ground: [groundAt(this.map, a[0], a[1]), groundAt(this.map, z[0], z[1])] as [number, number] };
    }));
    for (const b of this.items) {
      const pts = b.line.map(toLocal);
      if (b.tunnel) {
        // the way out of the ground: the heading at each end that comes up, pointing into the tunnel
        const ends: [number, number][] = [[0, 1], [pts.length - 1, pts.length - 2]];
        ends.forEach(([at, next], k) => {
          if (!b.portals[k]) return;
          const [p, q] = [pts[at]!, pts[next]!];
          const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
          if (l < 0.1) return;
          parts.push(buildPortal({ at: p, into: [(q[0] - p[0]) / l, (q[1] - p[1]) / l], width: b.widthM, kind: b.kind, ground: ground(p[0], p[1]) }));
          const end = b.line[at]!;
          this.probes.push({ lng: end[0], lat: end[1], z: groundAt(this.map, end[0], end[1]) });
        });
        continue;
      }
      const deck = buildDeck({ pts, width: b.widthM, kind: b.kind, mid: b.mid, ends: levels.get(b.id), ground });
      if (!deck) continue;
      parts.push(deck);
      this.piers += deck.piers;
      for (const end of [b.line[0]!, b.line[b.line.length - 1]!]) this.probes.push({ lng: end[0], lat: end[1], z: groundAt(this.map, end[0], end[1]) });
    }
    let floats = 0;
    for (const p of parts) floats += p.pos.length;
    const pos = new Float32Array(floats), col = new Float32Array(floats), nor = new Float32Array(floats);
    let at = 0;
    for (const p of parts) {
      pos.set(p.pos, at);
      for (let i = 0; i < p.col.length; i++) col[at + i] = p.col[i]! * LOOK_GAIN;
      nor.set(p.nor, at);
      at += p.pos.length;
    }
    this.mesh.geometry.dispose();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    this.mesh.geometry = g;
    this.triangles = floats / 9;
    this.stage.wake();
  }

  private clearMesh() {
    this.origin = null;
    this.probes = [];
    this.triangles = 0;
    this.piers = 0;
    this.mesh.geometry.dispose();
    this.mesh.geometry = new THREE.BufferGeometry();
  }

  /** Terrain tiles arrive after the bridges: when the ground under their ends changed, the decks are built again. */
  private onIdle = idleThrottle(() => this.stage.wake(), () => {
    if (!this.items.length) return;
    for (const p of this.probes) {
      if (Math.abs(groundAt(this.map, p.lng, p.lat) - p.z) > TERRAIN_STEP_M) { this.rebuild(); return; }
    }
  });

  update(frame: GeoFrame): boolean {
    this.drawn = false;
    if (!this.active || !this.origin || !this.triangles) return false;
    const [lng, lat] = this.origin;
    if (frame.occluded(lng, lat, 0)) { this.mesh.visible = false; return false; }
    this.mesh.visible = true;
    this.height.uEx.value = exaggeration(this.map);
    frame.place(this.matrix, lng + 360 * Math.round((this.map.getCenter().lng - lng) / 360), lat, 0);
    this.mesh.matrix.copy(this.matrix);
    this.mesh.matrixWorldNeedsUpdate = true;
    this.drawn = true;
    return false;
  }

  stats() {
    return { bridges: this.items.filter((b) => !b.tunnel).length, tunnels: this.items.filter((b) => b.tunnel).length, bridgeTriangles: this.triangles, bridgePiers: this.piers, bridgesDrawn: this.drawn ? this.items.length : 0 };
  }

  dispose() {
    this.map.off('idle', this.onIdle);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
