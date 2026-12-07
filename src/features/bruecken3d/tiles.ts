// The tiles bridges are built from. The map holds only the tiles of its view, and of those some at a coarser zoom than others: a bridge that
// runs out of the view would stop in mid air at the edge of the last tile, and the pieces of different zooms do not fit together. So the bridges
// are read from the zoom-14 tiles (the finest the base map has) that the source loads for itself, the tiles of the view and, for every bridge that
// is cut off at a tile edge, the tile it runs on into, until the bridge is whole (the browser's cache holds the tiles the map loaded already).
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { tileOf } from '../../data/tilePoints';
import { OFM_URL } from '../../data/endpoints';
import type { BridgeSample } from '../../ext/types';
import type { Box } from '../../map/view-reach';
import type { LngLat } from './chains';
import type { HintReader } from './hints';
import { GROUP_REACH_M } from './groups';
import { APPROACH_M } from './under';

export const TILE_ZOOM = 14;
/** most tiles kept (the view of a tilted camera over a big city is some 9; the bridges of it ask for more, see `MAX_EXTRA_TILES` in source.ts) */
const KEEP_TILES = 64;
/** a failed tile is tried again after this long (ms) */
const RETRY_MS = 15_000;
/** how often a hint tile that could not be read is tried again */
const HINT_TRIES = 8;

export type Feature = { properties?: Record<string, unknown> | null; geometry: { type: string; coordinates: unknown } };

/** what of a tile the bridges need */
export interface TileData {
  /** roads, railways and paths on a bridge or in a tunnel */
  bridges: Feature[];
  /** the ones at ground level */
  ground: Feature[];
  water: Feature[];
  /** rivers, canals, brooks (not those in a culvert) */
  waterway: Feature[];
  /** the outlines of bridges mapped as areas (`man_made=bridge`), those whole in the tile (one cut at its edge is whole in the next) */
  areas?: LngLat[][];
}

let template: Promise<string | undefined> | undefined;

export const tileKey = (x: number, y: number) => `${TILE_ZOOM}/${x}/${y}`;

const addressPattern = () => (template ??= fetch(OFM_URL).then(async (r) => (r.ok ? ((await r.json()) as { tiles?: string[] }).tiles?.[0] : undefined)).catch(() => { template = undefined; return undefined; }));

/** The tiles at zoom 14 that cover a box (at most `max`: the middle ones are kept when it would be more). */
export function tilesCovering(box: Box, max = 30): [number, number][] {
  const [x0, y1] = tileOf(box[0], box[1], TILE_ZOOM), [x1, y0] = tileOf(box[2], box[3], TILE_ZOOM);
  const out: [number, number][] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([x, y]);
  if (out.length <= max) return out;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return out.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy)).slice(0, max);
}

/** the tile that holds a place and, in `into`, those within `reach` metres of it */
function addTiles(into: Map<string, [number, number]>, p: LngLat, reach: number) {
  const dLat = reach / 111_320, dLng = reach / (111_320 * Math.max(0.05, Math.cos((p[1] * Math.PI) / 180)));
  const [x0, y1] = tileOf(p[0] - dLng, p[1] - dLat, TILE_ZOOM), [x1, y0] = tileOf(p[0] + dLng, p[1] + dLat, TILE_ZOOM);
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) into.set(tileKey(x, y), [x, y]);
}

/**
 * The zoom-14 tiles that a group of bridges is built from, whatever the view: those its lines pass over (and a margin beyond them: the neighbours
 * that make it a group, what is under the deck), and, around an end that rests on the ground, as far as the ramp is followed. A group is built only
 * when all of them are loaded (`bridgesOfTiles`): with one missing it would come out different.
 */
export function tilesOfGroup(members: readonly BridgeSample[]): [number, number][] {
  const out = new Map<string, [number, number]>();
  for (const b of members) {
    const kx = 111_320 * Math.cos((b.line[0]![1] * Math.PI) / 180);
    for (let i = 0; i < b.line.length; i++) {
      const p = b.line[i]!;
      addTiles(out, p, GROUP_REACH_M);
      if (i === 0) continue;
      // along the segment, so that a long straight stretch that crosses a tile without a vertex in it is covered
      const q = b.line[i - 1]!;
      const n = Math.floor(Math.hypot((p[0] - q[0]) * kx, (p[1] - q[1]) * 111_320) / 100);
      for (let k = 1; k <= n; k++) addTiles(out, [q[0] + ((p[0] - q[0]) * k) / (n + 1), q[1] + ((p[1] - q[1]) * k) / (n + 1)], GROUP_REACH_M);
    }
    // the tiles the outline of the bridge stands on: a piece beyond them under the same outline would join the group
    for (const t of b.hints?.outline?.tiles ?? []) out.set(tileKey(t[0], t[1]), t);
    if (!b.tunnel) ([0, 1] as const).forEach((end) => { if (b.grounded[end]) addTiles(out, end === 0 ? b.line[0]! : b.line[b.line.length - 1]!, APPROACH_M + GROUP_REACH_M); });
  }
  return [...out.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

/** Reads the layers of a tile that bridges are built from. */
export function decodeTile(data: Uint8Array, x: number, y: number, z = TILE_ZOOM): TileData {
  const tile = new VectorTile(new PbfReader(data));
  const out: TileData = { bridges: [], ground: [], water: [], waterway: [] };
  const read = (layer: string, into: (f: Feature) => void) => {
    const l = tile.layers[layer];
    for (let i = 0; l && i < l.length; i++) {
      const f = l.feature(i);
      const g = f.toGeoJSON(x, y, z);
      into({ properties: f.properties, geometry: g.geometry as unknown as Feature['geometry'] });
    }
  };
  const [w, n] = tileCorner(x, y, z), [e, s] = tileCorner(x + 1, y + 1, z);
  const inside = (c: number[]) => c[0]! >= w && c[0]! <= e && c[1]! >= s && c[1]! <= n;
  out.areas = [];
  read('transportation', (f) => {
    const b = f.properties?.brunnel;
    if (f.properties?.class === 'bridge') {
      const g = f.geometry;
      const polys = g.type === 'Polygon' ? [g.coordinates as number[][][]] : g.type === 'MultiPolygon' ? (g.coordinates as number[][][][]) : [];
      for (const poly of polys) if (poly[0] && poly[0].length >= 4 && poly[0].every(inside)) out.areas!.push(poly[0].map((c) => [c[0]!, c[1]!] as LngLat));
      return;
    }
    (b === 'bridge' || b === 'tunnel' ? out.bridges : out.ground).push(f);
  });
  read('water', (f) => out.water.push(f));
  read('waterway', (f) => { if (f.properties?.brunnel !== 'tunnel') out.waterway.push(f); });
  return out;
}

/** the north-west corner of a tile [lng, lat] */
function tileCorner(x: number, y: number, z: number): [number, number] {
  const n = 2 ** z;
  return [(x / n) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI];
}

/**
 * where the bytes of the tiles go (the bridge index, in a worker or inline): `bytes` null is no tile (open sea). `useHints` says once, before the first
 * tile, whether there are hint tiles (`addHints` takes them, null: a place without); where there are none a tile is complete with its own bytes.
 */
export interface TileSink {
  add(x: number, y: number, bytes: Uint8Array | null): void;
  /** `roads`: the tile of the `roads` archive of the same place, where that archive exists */
  addHints(x: number, y: number, bytes: Uint8Array | null, roads?: Uint8Array | null): void;
  useHints(on: boolean): void;
  drop(keys: string[]): void;
}

/**
 * Fetches the tiles for a sink and remembers which it has (the oldest are dropped past KEEP_TILES). With a hint reader every tile comes with its
 * hint tile: it counts as had when both are there (one that cannot be read counts as none, so the bridges are never held back by hints); where the hint file does not exist (`ready()` false, found out once) nothing is asked for.
 * A hint tile that could not be read (the network, a corrupt range: not a missing tile, which reads as null and is final) is read again after RETRY_MS, up to HINT_TRIES times;
 * when it comes, the sink takes it (`addHints` replaces the placeholder) and `onHints` tells the owner to look at the bridges again, which are then solved with the hints.
 */
export class TileFeed {
  private known = new Set<string>();
  private knownHints = new Set<string>();
  private inflight = new Map<string, Promise<void>>();
  private failed = new Map<string, number>();
  private hinted: Promise<boolean> | undefined;
  private hintsOn = false;
  private retrying = new Map<string, ReturnType<typeof setTimeout>>();
  private disposed = false;
  private roadsOn = false;
  private brunnelOn = false;
  /** `roads`: a second hint archive read with the first (the streets' widths), told to the sink together with it */
  constructor(private sink: TileSink, private hints?: HintReader, private onHints?: () => void, private roads?: HintReader) {}

  /** the hint tiles of a place from the archives there are (null: a place without); rejects when one could not be read */
  private readHints(x: number, y: number): Promise<[Uint8Array | null, Uint8Array | null]> {
    return Promise.all([this.brunnelOn ? this.hints!.read(x, y) : null, this.roadsOn ? this.roads!.read(x, y) : null]);
  }

  /** stops the retries of hint tiles */
  dispose(): void {
    this.disposed = true;
    for (const t of this.retrying.values()) clearTimeout(t);
    this.retrying.clear();
  }

  /** reads a hint tile again after a while (the tile is already in the sink without hints); `left` tries more */
  private retryHints(key: string, x: number, y: number, left = HINT_TRIES) {
    if (left <= 0 || this.disposed || this.retrying.has(key)) return;
    this.retrying.set(key, setTimeout(async () => {
      this.retrying.delete(key);
      // the tile went out of the cache meanwhile: its hints are asked for again with it
      if (this.disposed || !this.known.has(key)) return;
      let bytes: [Uint8Array | null, Uint8Array | null];
      try { bytes = await this.readHints(x, y); } catch { this.retryHints(key, x, y, left - 1); return; }
      if (this.disposed || !this.known.has(key)) return;
      this.sink.addHints(x, y, ...bytes);
      this.onHints?.();
    }, RETRY_MS));
  }

  /** whether the sink has the tile (and its hint tile, where there are any) */
  has(x: number, y: number): boolean {
    const key = tileKey(x, y);
    return this.known.has(key) && (!this.hintsOn || this.knownHints.has(key));
  }

  /** whether there are hint tiles: asked once, and told to the sink before anything else */
  private useHints(): Promise<boolean> {
    const ready = (r?: HintReader) => (r ? r.ready().catch(() => false) : Promise.resolve(false));
    return (this.hinted ??= Promise.all([ready(this.hints), ready(this.roads)]).then(([brunnel, roads]) => {
      this.brunnelOn = brunnel; this.roadsOn = roads; this.hintsOn = brunnel || roads;
      this.sink.useHints(this.hintsOn);
      return this.hintsOn;
    }));
  }

  /** Loads a tile (once; a failed one is tried again after a while). Resolves when the sink has it, or it has failed. */
  load(x: number, y: number): Promise<void> {
    const key = tileKey(x, y);
    if (this.has(x, y)) return Promise.resolve();
    const running = this.inflight.get(key);
    if (running) return running;
    if (Date.now() - (this.failed.get(key) ?? -Infinity) < RETRY_MS) return Promise.resolve();
    const bridges = async () => {
      if (this.known.has(key)) return;
      const pattern = await addressPattern();
      if (!pattern) throw new Error('no tile address');
      const res = await fetch(pattern.replace('{z}', String(TILE_ZOOM)).replace('{x}', String(x)).replace('{y}', String(y)));
      // no tile is an empty tile (open sea)
      if (!res.ok && res.status !== 404) throw new Error(`tile ${res.status}`);
      this.sink.add(x, y, res.ok ? new Uint8Array(await res.arrayBuffer()) : null);
      this.known.add(key);
    };
    const hints = async () => {
      if (this.knownHints.has(key)) return;
      // a hint tile that cannot be read is taken as one without hints for now (the bridges are not held back by hints that are only a refinement) and read again later
      let bytes: [Uint8Array | null, Uint8Array | null] = [null, null], failed = false;
      try { bytes = await this.readHints(x, y); } catch { failed = true; }
      this.sink.addHints(x, y, ...bytes);
      this.knownHints.add(key);
      if (failed) this.retryHints(key, x, y);
    };
    const p = (async () => {
      const on = await this.useHints();
      await Promise.all(on ? [bridges(), hints()] : [bridges()]);
      if (this.known.size > KEEP_TILES) {
        const old = [...this.known].slice(0, this.known.size - KEEP_TILES);
        for (const k of old) { this.known.delete(k); this.knownHints.delete(k); clearTimeout(this.retrying.get(k)); this.retrying.delete(k); }
        this.sink.drop(old);
      }
    })().catch(() => { this.failed.set(key, Date.now()); }).finally(() => { this.inflight.delete(key); });
    this.inflight.set(key, p);
    return p;
  }
}
