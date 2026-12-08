// The elevation tiles shaped by what an extension solved (the ramps, bridge ends, tunnel cuttings and steps of Orbis Pro's 3D bridges, `ext/types.ts`).
// This is the base's side: it keeps the shapes, tells the tile protocol (`dem-protocol.ts`) which touch a tile, switches the map's terrain sources to the
// shaped URL while an extension holds a claim, and asks for a tile again once shapes arrive that touch it and it was delivered without them.
//
// Without a claim nothing here runs: the sources have the plain URL and the tiles go out as the server sent them.
import type { Map as MlMap } from 'maplibre-gl';
import type { ShapeGroup, TerrainShaping } from '../ext/types';
import { DEM_TILES, DEM_TILES_SHAPED } from './dem-urls';
import type { ShapeReply, ShapeRequest } from './dem-shape.worker';
import { shapeImage } from './dem-shape-image';
import { groupsTouching, SHAPE_MIN_ZOOM, tileBox } from './shape-dem';

/** a tile waits this long for the shapes that are being solved for it, then goes out unshaped (ms) */
export const WAIT_MS = 150;
/** tiles asked for again are collected this long, so that a build's groups make one request (ms) */
const REFRESH_MS = 300;
const MAX_GROUPS = 800;
const MAX_TILES = 700;

type Box = readonly [number, number, number, number];
const meets = (a: Box, b: Box) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

interface Delivered { z: number; x: number; y: number; box: Box; used: Map<string, string> }

export class DemShaping {
  private claims = 0;
  /** the shapes by id, the newest last (the oldest go first when there are too many) */
  private groups = new Map<string, ShapeGroup>();
  private pending: readonly Box[] | null = null;
  private waiters = new Set<{ box: Box; done: () => void }>();
  /** the tiles handed to the map since the claim: which shapes each had */
  private delivered = new Map<string, Delivered>();
  private ml: MlMap | undefined;
  private sources: string[] = [];
  private queue = new Map<string, { z: number; x: number; y: number }>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** how the map's tiles were shaped, for tests and the console: tiles shaped, worker time (ms) */
  readonly stats = { shaped: 0, unshaped: 0, refreshed: 0, ms: 0, maxMs: 0 };

  /** what an extension gets (`ExtensionHost.terrainShaping`) */
  readonly api: TerrainShaping = {
    claim: () => this.claim(),
    expect: (boxes) => this.expect(boxes),
    set: (groups) => this.set(groups),
  };

  /** true while a claim is held: the map's terrain is read from the shaped URL */
  get active(): boolean { return this.claims > 0; }
  /** the tile URL of the terrain sources now */
  get template(): string { return this.active ? DEM_TILES_SHAPED : DEM_TILES; }

  /** The map whose terrain sources (`ids`) are switched to the shaped URL and back. */
  attach(ml: MlMap, ids: readonly string[]) {
    this.ml = ml;
    this.sources = ids.slice();
    if (this.active) this.retile();
  }
  detach() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.queue.clear();
    this.ml = undefined;
  }

  private claim(): () => void {
    this.claims++;
    if (this.claims === 1) this.retile();
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      if (--this.claims === 0) { this.forget(); this.retile(); }
    };
  }

  private forget() {
    this.groups.clear();
    this.delivered.clear();
    this.queue.clear();
    this.pending = null;
    this.wake();
  }

  /** the sources load their tiles from the URL of the moment (they start again: the map keeps what it shows until the new tiles are there) */
  private retile() {
    const ml = this.ml;
    if (!ml) return;
    for (const id of this.sources) {
      const src = ml.getSource(id) as { setTiles?: (t: string[]) => unknown } | undefined;
      src?.setTiles?.([this.template]);
    }
  }

  private expect(boxes: readonly Box[] | null) {
    this.pending = boxes && boxes.length ? boxes : null;
    this.wake();
  }

  private set(groups: readonly ShapeGroup[]) {
    if (!this.active) return;
    const changed: ShapeGroup[] = [];
    for (const g of groups) {
      if (this.groups.get(g.id)?.sig === g.sig) continue;
      this.groups.delete(g.id);
      this.groups.set(g.id, g);
      changed.push(g);
    }
    while (this.groups.size > MAX_GROUPS) this.groups.delete(this.groups.keys().next().value!);
    this.pending = null;
    this.wake();
    // the tiles already delivered that these shapes touch and that had other (or none): asked for again
    for (const g of changed) {
      for (const [key, t] of this.delivered) if (t.used.get(g.id) !== g.sig && meets(t.box, g.box)) this.queue.set(key, { z: t.z, x: t.x, y: t.y });
    }
    if (this.queue.size && this.timer === undefined) this.timer = setTimeout(() => this.refresh(), REFRESH_MS);
  }

  private refresh() {
    this.timer = undefined;
    const ml = this.ml;
    const ids = [...this.queue.values()];
    this.queue.clear();
    if (!ml || !this.active || !ids.length) return;
    this.stats.refreshed += ids.length;
    for (const id of this.sources) if (ml.getSource(id)) ml.refreshTiles(id, ids);
  }

  /** Takes the shapes of one owner out again while others keep their claim; the tiles that had them are asked for again. */
  remove(ids: readonly string[]) {
    const gone = ids.filter((id) => this.groups.delete(id));
    if (!gone.length) return;
    for (const [key, t] of this.delivered) if (gone.some((id) => t.used.has(id))) this.queue.set(key, { z: t.z, x: t.x, y: t.y });
    if (this.queue.size && this.timer === undefined) this.timer = setTimeout(() => this.refresh(), REFRESH_MS);
  }

  /** Resolves when no shapes are being solved for the tile any more, at the latest after WAIT_MS. */
  ready(z: number, x: number, y: number): Promise<void> {
    if (!this.active || z < SHAPE_MIN_ZOOM) return Promise.resolve();
    const box = tileBox(z, x, y);
    if (!this.waits(box)) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const w = { box, done: () => { clearTimeout(timer); this.waiters.delete(w); resolve(); } };
      const timer = setTimeout(w.done, WAIT_MS);
      this.waiters.add(w);
    });
  }

  private waits(box: Box): boolean { return !!this.pending?.some((b) => meets(b, box)); }
  private wake() { for (const w of [...this.waiters]) if (!this.waits(w.box)) w.done(); }

  /** the groups that touch the tile, to shape it by (empty: deliver it as it is) */
  shapesFor(z: number, x: number, y: number): ShapeGroup[] {
    return this.active && z >= SHAPE_MIN_ZOOM ? groupsTouching(this.groups.values(), z, x, y) : [];
  }

  /** a tile went to the map with these shapes (none: unshaped): kept to ask for it again if shapes come that it lacked */
  record(z: number, x: number, y: number, used: readonly ShapeGroup[]) {
    if (!this.active || z < SHAPE_MIN_ZOOM) return;
    const key = `${z}/${x}/${y}`;
    this.delivered.delete(key);
    this.delivered.set(key, { z, x, y, box: tileBox(z, x, y), used: new Map(used.map((g) => [g.id, g.sig])) });
    while (this.delivered.size > MAX_TILES) this.delivered.delete(this.delivered.keys().next().value!);
    // shapes that came while the tile was on its way (`set` did not know it then): asked for again
    if (this.shapesFor(z, x, y).some((g) => this.delivered.get(key)?.used.get(g.id) !== g.sig)) this.again([key, { z, x, y }]);
  }

  private again(...tiles: [string, { z: number; x: number; y: number }][]) {
    for (const [key, t] of tiles) this.queue.set(key, t);
    if (this.queue.size && this.timer === undefined) this.timer = setTimeout(() => this.refresh(), REFRESH_MS);
  }

  private worker: Worker | null | undefined;
  private nextId = 1;
  private waiting = new Map<number, { resolve: (r: ArrayBuffer | null) => void; reject: (e: Error) => void }>();

  /** The shaped PNG of a tile's bytes, null where the shapes changed nothing; in the worker, inline where there is none. */
  async shape(data: ArrayBuffer, z: number, x: number, y: number, groups: ShapeGroup[]): Promise<ArrayBuffer | null> {
    const t0 = performance.now();
    const png = await this.run(data, z, x, y, groups);
    const ms = performance.now() - t0;
    if (png) { this.stats.shaped++; this.stats.ms += ms; this.stats.maxMs = Math.max(this.stats.maxMs, ms); } else this.stats.unshaped++;
    return png;
  }

  private run(data: ArrayBuffer, z: number, x: number, y: number, groups: ShapeGroup[]): Promise<ArrayBuffer | null> {
    if (this.worker === undefined) {
      try {
        if (typeof Worker === 'undefined') throw new Error('no workers');
        const w = new Worker(new URL('./dem-shape.worker.ts', import.meta.url), { type: 'module' });
        w.onmessage = (e: MessageEvent<ShapeReply>) => {
          const p = this.waiting.get(e.data.id);
          this.waiting.delete(e.data.id);
          if (e.data.error) p?.reject(new Error(e.data.error)); else p?.resolve(e.data.png);
        };
        w.onerror = () => { for (const p of this.waiting.values()) p.reject(new Error('shape worker failed')); this.waiting.clear(); w.terminate(); this.worker = null; };
        this.worker = w;
      } catch { this.worker = null; }
    }
    const w = this.worker;
    if (!w) return shapeImage(data, z, x, y, groups);
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.waiting.set(id, { resolve, reject });
      // a copy goes over: the original stays for the tile that is delivered as it is when this fails
      const copy = data.slice(0);
      w.postMessage({ id, data: copy, z, x, y, groups } satisfies ShapeRequest, [copy]);
    });
  }
}

export const demShaping = new DemShaping();
