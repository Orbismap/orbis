// From the tiles of the set `indoor` (orbis-data, collectors/indoor.mjs) to the plan of the venue in view. The tiles hold every object whole
// with all its OSM tags and `@type`/`@id`, so the copies of neighbouring tiles are dropped by id. No map and no DOM: it runs in the worker.
import { VectorTile } from '@mapbox/vector-tile';
import type { Feature, FeatureCollection } from 'geojson';
import { PbfReader } from 'pbf';
import type { BBox, LngLat } from '../../core/geo';
import type { LandmarkMask } from '../../data/landmarks';
import { tileOf } from '../../data/tilePoints';
import { buildIndoor, focusVenue, sceneAt, storeyOf, type FocusedVenue, type IndoorModel, type IndoorScene } from './build';
import type { LevelNames } from './levelnames';
import { MAX_TILES, READ_REACH_M, VENUE_REACH_M } from './measures';
import { groundOutline, outlineSamples, type GroundOutline } from './outline';

export const INDOOR_ZOOM = 15;
const LAYER = 'indoor';
/** decoded tiles kept */
const KEEP_TILES = 96;
const M_PER_DEG = 111_320;

export type Tile = [x: number, y: number];
export type ReadTile = (x: number, y: number) => Promise<Uint8Array | null>;

/** what the map needs to know of a plan besides its scenes; all of it can be posted from a worker */
export interface PlanInfo {
  /** changes when the venue or what is known of it does */
  key: string;
  venue: string;
  levels: number[];
  names: Map<number, LevelNames>;
  defaultLevel: number;
  center: LngLat;
  cut: LandmarkMask;
  ground: GroundOutline;
}
/** `same`: the venue in view is the one already given */
export type Look = { same: true } | { plan: PlanInfo | null };

/** the tiles a box touches once it is grown by `margin` metres */
export function tilesFor([w, s, e, n]: BBox, margin: number): Tile[] {
  const dy = margin / M_PER_DEG, dx = dy / Math.cos((((s + n) / 2) * Math.PI) / 180);
  const [x0, y0] = tileOf(w - dx, n + dy, INDOOR_ZOOM), [x1, y1] = tileOf(e + dx, s - dy, INDOOR_ZOOM);
  const out: Tile[] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([x, y]);
  return out;
}

export function tileFeatures(bytes: Uint8Array, x: number, y: number): Feature[] {
  const layer = new VectorTile(new PbfReader(bytes)).layers[LAYER];
  const out: Feature[] = [];
  for (let i = 0; layer && i < layer.length; i++) out.push(layer.feature(i).toGeoJSON(x, y, INDOOR_ZOOM) as Feature);
  return out;
}

/** every object once */
export function joinTiles(tiles: readonly (readonly Feature[])[]): FeatureCollection {
  const byKey = new Map<string, Feature>();
  for (const features of tiles) for (const f of features) byKey.set(`${f.properties?.['@type']}/${f.properties?.['@id']}`, f);
  return { type: 'FeatureCollection', features: [...byKey.values()] };
}

export class IndoorSource {
  private readonly tiles = new Map<string, Promise<Feature[]>>();
  private model: IndoorModel | null = null;
  private key = '';

  constructor(private readonly read: ReadTile) {}

  private tile([x, y]: Tile): Promise<Feature[]> {
    const id = `${x}/${y}`;
    let hit = this.tiles.get(id);
    if (hit) this.tiles.delete(id);
    else hit = this.read(x, y).then((bytes) => (bytes ? tileFeatures(bytes, x, y) : [])).catch((e) => { this.tiles.delete(id); throw e; });
    this.tiles.set(id, hit);
    if (this.tiles.size > KEEP_TILES) this.tiles.delete(this.tiles.keys().next().value!);
    return hit;
  }

  /** The venue at a place. It is followed into further tiles until it is whole, so that it is the same from wherever it is looked at. */
  async look(at: LngLat): Promise<Look> {
    const wanted = new Map<string, Tile>(tilesFor([at[0], at[1], at[0], at[1]], READ_REACH_M).map((t) => [t.join('/'), t]));
    let data: FeatureCollection, focus: FocusedVenue | null;
    for (;;) {
      data = joinTiles(await Promise.all([...wanted.values()].map((t) => this.tile(t))));
      focus = focusVenue(data, at);
      if (!focus) break;
      const more = tilesFor(focus.bounds, VENUE_REACH_M).filter((t) => !wanted.has(t.join('/')));
      if (!more.length || wanted.size + more.length > MAX_TILES) break;
      for (const t of more) wanted.set(t.join('/'), t);
    }
    const key = focus ? `${focus.seed}|${focus.size}` : '';
    if (key === this.key) return { same: true };
    this.key = key;
    this.model = focus ? buildIndoor(data, focus.seed) : null;
    const model = this.model;
    if (!model || !model.levels.length) return { plan: null };
    const rings = groundOutline(model);
    return {
      plan: {
        key, venue: focus!.seed, levels: model.levels, names: model.names, defaultLevel: model.defaultLevel, center: model.center, cut: model.cut,
        ground: { rings, samples: outlineSamples(model, rings) },
      },
    };
  }

  /** what to draw of the plan `key` while `level` is shown; null once there is another plan */
  scene(key: string, level: number): IndoorScene | null {
    return this.model && key === this.key ? sceneAt(this.model, level) : null;
  }

  /** merges the floor and walls of one more level ahead of time; false when all are done */
  warm(): boolean {
    const model = this.model;
    const level = model?.levels.find((l) => !model.storeys.has(l));
    if (level === undefined) return false;
    storeyOf(model!, level);
    return true;
  }
}
