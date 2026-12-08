// The debug view of the 3D streets (layer option "Debug-Ansicht", or `?strassendebug` in the address): what the build made, drawn over the map, and
// `window.__strassen` to ask about it from the console. How to use it: docs/STRASSEN-DEBUG.md. Only loaded when asked for.
//
// Drawn without a depth test, at the real heights: nothing of it hides under the terrain or the slabs.
//   white   street centre lines (roads), with a dot at every point of the line
//   green   footways and cycle ways
//   orange  the stretches a ramp or deck carries
//   yellow  junction outlines (kerb edges), cyan: their mouths
//   magenta forks (the round patch where roads run into each other)
//   red     junctions given up
//   terrain shapes (off by default): red digs, blue beds, at the height the terrain is brought to
import type { Map as MlMap, MapMouseEvent, GeoJSONSource } from 'maplibre-gl';
import * as THREE from 'three';
import type { RoadNetSample, ShapeGroup } from '../../ext/types';
import type { XY } from './deck';
import { StableGround, tilesOfBox, webReader } from './ground';
import { levelGround } from './levelground';
import { localFrame, type Scene } from './scene';

/** what a build tells about its streets (`scene.ts`, only when the net asks for it); local metres of the build */
export interface SceneDebug {
  streets: { cls: string; width: number; level: number; path: boolean; bridge: boolean; p: XY[]; top: number[]; carried: boolean[] }[];
  junctions: { ring: XY[]; z: number[]; kerb: boolean[]; arms: number; level: number }[];
  forks: { at: XY; z: number; half: number; level: number }[];
  skipped: XY[];
  /** the bridge pieces: what the solver was given (`grounded`, `joins`, `needs`, the ground it read) and the deck's heights it gave */
  decks: { id: string; kind: string; layer: number; grounded: readonly boolean[]; joins: string[][]; needs: unknown; hints?: unknown; p: XY[]; ground: number[]; z: number[]; onDeck?: boolean[] }[];
}

export interface Built { scene: Scene; origin: [number, number]; net: RoadNetSample | null }

export interface ViewOptions { lines: boolean; junctions: boolean; shapes: boolean; labels: boolean; mesh: boolean; wireframe: boolean }

const SOURCE = 'strassen-debug';
const SHAPE_M = 111_200;

/** the distance of (x, y) to the segment a-b, and where along it the nearest point is (0..1) */
function toSegment(x: number, y: number, a: XY, b: XY): [number, number] {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return [Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t), t];
}

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const inside = (ring: readonly XY[], x: number, y: number) => ring.reduce((on, a, i) => {
  const b = ring[(i + ring.length - 1) % ring.length]!;
  return (a[1] > y) !== (b[1] > y) && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]) ? !on : on;
}, false);

export class StreetDebug {
  private view: ViewOptions = { lines: true, junctions: true, shapes: false, labels: true, mesh: true, wireframe: false };
  private built: Built | null = null;
  private group = new THREE.Group();
  private ground: StableGround;
  private material: THREE.LineBasicMaterial;
  private dots: THREE.PointsMaterial;

  constructor(
    private map: MlMap, parent: THREE.Object3D, private streets: THREE.Mesh, patch: (m: THREE.Material) => void,
    elevationTiles: string, private wake: () => void,
  ) {
    this.ground = new StableGround(webReader(elevationTiles));
    this.material = new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true });
    this.dots = new THREE.PointsMaterial({ vertexColors: true, depthTest: false, transparent: true, size: 5, sizeAttenuation: false });
    patch(this.material);
    patch(this.dots);
    parent.add(this.group);
    map.on('click', this.onClick);
    (window as unknown as { __strassen?: unknown }).__strassen = {
      help: 'probe(lng,lat) | check(radiusM) | dump(radiusM) | show({lines,junctions,shapes,labels,mesh,wireframe}) | summary() | last (what was built)',
      probe: (lng?: number, lat?: number) => this.probe(lng ?? this.map.getCenter().lng, lat ?? this.map.getCenter().lat),
      check: (radius = 80) => this.check(radius),
      dump: (radius = 60) => this.dump(radius),
      show: (o: Partial<ViewOptions>) => { Object.assign(this.view, o); this.draw(); return { ...this.view }; },
      summary: () => this.summary(),
      get last() { return self.built; },
    };
    const self = this;
  }

  set(built: Built) {
    this.built = built;
    this.draw();
  }

  /** the mesh was exchanged: its look as asked for */
  private styleMesh() {
    this.streets.visible = this.view.mesh;
    const m = this.streets.material as THREE.MeshLambertMaterial;
    m.wireframe = this.view.wireframe;
  }

  private clear() {
    for (const o of [...this.group.children]) {
      (o as THREE.Line).geometry.dispose();
      this.group.remove(o);
    }
  }

  private draw() {
    this.clear();
    this.styleMesh();
    const b = this.built, d = b?.scene.debug;
    if (!b || !d) { this.labels([]); this.wake(); return; }
    const pos: number[] = [], col: number[] = [], gnd: number[] = [];
    const dotPos: number[] = [], dotCol: number[] = [], dotGnd: number[] = [];
    const line = (a: XY, za: number, c: XY, zc: number, rgb: number[]) => {
      pos.push(a[0], a[1], za, c[0], c[1], zc);
      col.push(...rgb, ...rgb);
      gnd.push(za - 0.2, zc - 0.2);
    };
    const labels: { at: XY; text: string }[] = [];
    if (this.view.lines) d.streets.forEach((s, id) => {
      const base = s.path ? [0.2, 1, 0.3] : [1, 1, 1];
      s.p.forEach((q, i) => {
        const rgb = s.carried[i] ? [1, 0.55, 0] : base;
        dotPos.push(q[0], q[1], s.top[i]! + 0.05);
        dotCol.push(...rgb);
        dotGnd.push(s.top[i]! - 0.2);
        if (s.p[i + 1]) line(q, s.top[i]! + 0.05, s.p[i + 1]!, s.top[i + 1]! + 0.05, rgb);
      });
      const m = s.p[s.p.length >> 1]!;
      if (!s.path) labels.push({ at: m, text: `#${id} ${s.cls} ${s.width}m${s.level ? ` L${s.level}` : ''}` });
    });
    if (this.view.junctions) {
      d.junctions.forEach((j, id) => {
        j.ring.forEach((a, i) => { const k = (i + 1) % j.ring.length; line(a, j.z[i]! + 0.1, j.ring[k]!, j.z[k]! + 0.1, j.kerb[i] ? [1, 0.9, 0] : [0, 0.9, 1]); });
        labels.push({ at: j.ring.reduce<XY>((m, q) => [m[0] + q[0] / j.ring.length, m[1] + q[1] / j.ring.length], [0, 0]), text: `J${id} (${j.arms})` });
      });
      d.forks.forEach((f, id) => {
        const at = (k: number): XY => [f.at[0] + f.half * Math.cos((k * Math.PI) / 8), f.at[1] + f.half * Math.sin((k * Math.PI) / 8)];
        for (let k = 0; k < 16; k++) line(at(k), f.z + 0.1, at(k + 1), f.z + 0.1, [1, 0, 1]);
        labels.push({ at: f.at, text: `F${id}` });
      });
      const z = d.streets[0]?.top[0] ?? 0;
      for (const [x, y] of d.skipped) { line([x - 3, y - 3], z + 1, [x + 3, y + 3], z + 1, [1, 0, 0]); line([x - 3, y + 3], z + 1, [x + 3, y - 3], z + 1, [1, 0, 0]); }
    }
    if (this.view.shapes) for (const [kind, pts] of this.shapeLines(b)) for (let i = 0; i + 1 < pts.length; i++) {
      if (pts[i + 1]!.start) continue;
      line(pts[i]!.at, pts[i]!.z, pts[i + 1]!.at, pts[i + 1]!.z, kind === 'dig' ? [1, 0.2, 0.2] : [0.3, 0.5, 1]);
    }
    const geometry = (p: number[], c: number[], g: number[]) => {
      const out = new THREE.BufferGeometry();
      out.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      out.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
      out.setAttribute('gnd', new THREE.Float32BufferAttribute(g, 1));
      return out;
    };
    for (const o of [new THREE.LineSegments(geometry(pos, col, gnd), this.material), new THREE.Points(geometry(dotPos, dotCol, dotGnd), this.dots)]) {
      o.frustumCulled = false;
      o.renderOrder = 999;
      // in the frame of the streets' mesh
      o.matrixAutoUpdate = false;
      o.matrix = this.streets.matrix;
      this.group.add(o);
    }
    this.labels(this.view.labels ? labels.map((l) => ({ at: localFrame(b.origin).fromLocal(l.at), text: l.text })) : []);
    this.wake();
  }

  /** the terrain shapes of lines, in the build's metres, by kind */
  private shapeLines(b: Built): [string, { at: XY; z: number; start: boolean }[]][] {
    const { toLocal } = localFrame(b.origin);
    const out: [string, { at: XY; z: number; start: boolean }[]][] = [['dig', []], ['bed', []]];
    for (const g of b.scene.shapes) {
      const kx = SHAPE_M * Math.cos((g.anchor[1] * Math.PI) / 180);
      for (const s of g.shapes) {
        if (s.kind !== 'dig' && s.kind !== 'bed') continue;
        const list = out[s.kind === 'dig' ? 0 : 1]![1];
        s.z.forEach((z, i) => list.push({ at: toLocal([g.anchor[0] + s.line[i * 2]! / kx, g.anchor[1] + s.line[i * 2 + 1]! / SHAPE_M]), z, start: i === 0 }));
      }
    }
    return out;
  }

  private labels(items: { at: [number, number]; text: string }[]) {
    const data = { type: 'FeatureCollection' as const, features: items.map((i) => ({ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: i.at }, properties: { t: i.text } })) };
    const have = this.map.getSource(SOURCE) as GeoJSONSource | undefined;
    if (have) { have.setData(data); return; }
    // a font the basemap's own labels use: another may not be there
    const font = (this.map.getStyle()?.layers ?? []).map((l) => (l.type === 'symbol' ? (l.layout?.['text-font'] as unknown) : undefined)).find((f) => Array.isArray(f) && typeof f[0] === 'string') as string[] | undefined;
    this.map.addSource(SOURCE, { type: 'geojson', data });
    this.map.addLayer({
      id: SOURCE, type: 'symbol', source: SOURCE, minzoom: 17,
      layout: { 'text-field': ['get', 't'], 'text-size': 11, ...(font ? { 'text-font': font } : {}) },
      paint: { 'text-color': '#ffe08a', 'text-halo-color': '#000', 'text-halo-width': 1.5 },
    });
  }

  private onClick = (e: MapMouseEvent) => {
    void this.probe(e.lngLat.lng, e.lngLat.lat).then((r) => console.log('[strassen]', JSON.stringify(r)));
  };

  summary() {
    const b = this.built, d = b?.scene.debug;
    if (!b || !d) return null;
    return { origin: b.origin, streets: d.streets.length, junctions: d.junctions.length, forks: d.forks.length, skipped: d.skipped.length, shapeGroups: b.scene.shapes.length, shapes: b.scene.shapes.reduce((n, g: ShapeGroup) => n + g.shapes.length, 0), ms: Math.round(b.scene.stats.msTotal) };
  }

  /** the height the terrain is drawn at (without the exaggeration), null without terrain */
  private drawn(lng: number, lat: number): number | null {
    const ex = this.map.getTerrain()?.exaggeration;
    const h = this.map.queryTerrainElevation({ lng, lat });
    return typeof ex === 'number' && ex > 0.05 && typeof h === 'number' ? h / ex : null;
  }

  /** everything at one place: the ground (read, smoothed, drawn), the streets, junctions and shapes there */
  async probe(lng: number, lat: number) {
    const b = this.built, d = b?.scene.debug;
    if (!b || !d) return null;
    const { toLocal, fromLocal, kx } = localFrame(b.origin);
    const [x, y] = toLocal([lng, lat]);
    await this.ground.load(tilesOfBox([lng - 0.001, lat - 0.001, lng + 0.001, lat + 0.001]));
    const read = this.ground.localReader(b.origin[0], b.origin[1], kx, SHAPE_M);
    const raw = (px: number, py: number) => read(px, py) ?? 0;
    const streets = d.streets.flatMap((s, id) => {
      let best: { id: number; cls: string; width: number; level: number; path: boolean; off: number; top: number; carried: boolean; point: number } | undefined;
      for (let i = 0; i + 1 < s.p.length; i++) {
        const [off, t] = toSegment(x, y, s.p[i]!, s.p[i + 1]!);
        if (off <= s.width / 2 + 0.7 && (!best || off < best.off)) best = { id, cls: s.cls, width: s.width, level: s.level, path: s.path, off: round(off), top: round(s.top[i]! + (s.top[i + 1]! - s.top[i]!) * t, 3), carried: s.carried[i]!, point: i };
      }
      return best ? [best] : [];
    });
    return {
      at: [round(lng, 6), round(lat, 6)], local: [round(x), round(y)],
      ground: { read: round(raw(x, y), 3), smooth: round(levelGround(raw, toLocal, fromLocal)(x, y), 3), drawn: this.drawn(lng, lat) },
      streets,
      junctions: d.junctions.flatMap((j, id) => (inside(j.ring, x, y) ? [{ id, arms: j.arms, level: j.level }] : [])),
      forks: d.forks.flatMap((f, id) => (Math.hypot(f.at[0] - x, f.at[1] - y) < f.half + 3 ? [{ id, ...f }] : [])),
    };
  }

  /** looks for what goes wrong within `radius` of the middle of the view: terrain over a street, kinks in a road's heights, junctions given up */
  check(radius = 80) {
    const b = this.built, d = b?.scene.debug;
    if (!b || !d) return null;
    const { toLocal, fromLocal } = localFrame(b.origin);
    const c = this.map.getCenter();
    const [cx, cy] = toLocal([c.lng, c.lat]);
    const near = (x: number, y: number) => Math.hypot(x - cx, y - cy) <= radius;
    const { pos, nor } = b.scene.streets;
    let samples = 0, unknown = 0;
    const over: { by: number; at: [number, number] }[] = [];
    for (let v = 0; v < pos.length / 3; v += 3) {
      // the tops only: the sides go into the ground on purpose
      if (nor[v * 3 + 2]! < 120) continue;
      const i = v * 3;
      const x = (pos[i]! + pos[i + 3]! + pos[i + 6]!) / 3, y = (pos[i + 1]! + pos[i + 4]! + pos[i + 7]!) / 3, z = (pos[i + 2]! + pos[i + 5]! + pos[i + 8]!) / 3;
      if (!near(x, y)) continue;
      const [lng, lat] = fromLocal([x, y]);
      const h = this.drawn(lng, lat);
      if (h === null) { unknown++; continue; }
      samples++;
      if (h > z) over.push({ by: round(h - z), at: [round(lng, 6), round(lat, 6)] });
    }
    const kinks: { percent: number; street: number; at: [number, number] }[] = [];
    d.streets.forEach((s, id) => {
      if (s.path) return;
      for (let i = 1; i + 1 < s.p.length; i++) {
        const q = s.p[i]!;
        const a = Math.hypot(q[0] - s.p[i - 1]![0], q[1] - s.p[i - 1]![1]), e = Math.hypot(s.p[i + 1]![0] - q[0], s.p[i + 1]![1] - q[1]);
        if (a < 2 || e < 2 || !near(q[0], q[1])) continue;
        const percent = Math.abs((s.top[i + 1]! - s.top[i]!) / e - (s.top[i]! - s.top[i - 1]!) / a) * 100;
        if (percent > 3) { const [lng, lat] = fromLocal(q); kinks.push({ percent: round(percent, 1), street: id, at: [round(lng, 6), round(lat, 6)] }); }
      }
    });
    over.sort((a, b2) => b2.by - a.by);
    kinks.sort((a, b2) => b2.percent - a.percent);
    return {
      radius,
      terrainOverStreet: { samples, unknown, count: over.length, share: samples ? round(over.length / samples, 4) : 0, worst: over.slice(0, 5) },
      kinks: { count: kinks.length, worst: kinks.slice(0, 5) },
      skippedJunctions: d.skipped.filter(([x, y]) => near(x, y)).map((q) => fromLocal(q).map((v) => round(v, 6))),
    };
  }

  /** the net within `radius` of the middle of the view, small enough to copy: for `render.tool.test.ts` and for fixtures */
  dump(radius = 60) {
    const b = this.built;
    if (!b?.net) return null;
    const c = this.map.getCenter();
    const { toLocal } = localFrame([c.lng, c.lat]);
    const near = (line: readonly (readonly [number, number])[]) => line.map(toLocal).some((p, i, all) => toSegment(0, 0, p, all[i + 1] ?? p)[0] <= radius);
    const pts = (line: readonly (readonly [number, number])[]) => line.map((p) => toLocal(p).map((v) => round(v, 1)));
    const n = b.net;
    return JSON.stringify({
      origin: [round(c.lng, 6), round(c.lat, 6)],
      roads: n.roads.filter((r) => near(r.line)).map((r) => [r.cls, r.width, r.level, +r.path, +r.bridge, r.mid, pts(r.line)]),
      marks: n.marks.filter((m) => near(m.line)).map((m) => [m.mid, m.level, +m.bridge, pts(m.line)]),
      zebras: n.zebras.filter((z) => near(z.stripes[0] ?? [])).map((z) => [z.level, +z.bridge, z.stripes.map(pts)]),
    });
  }

  dispose() {
    this.map.off('click', this.onClick);
    this.clear();
    this.group.removeFromParent();
    this.material.dispose();
    this.dots.dispose();
    this.streets.visible = true;
    (this.streets.material as THREE.MeshLambertMaterial).wireframe = false;
    if (this.map.getLayer(SOURCE)) this.map.removeLayer(SOURCE);
    if (this.map.getSource(SOURCE)) this.map.removeSource(SOURCE);
    delete (window as unknown as { __strassen?: unknown }).__strassen;
  }
}
