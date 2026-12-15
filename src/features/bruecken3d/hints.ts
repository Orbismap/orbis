// The hint tiles (`brunnel.pmtiles` of the bucket `orbis-osm`, zoom 14, from OpenStreetMap): what the OpenFreeMap tiles do not hold of bridges and
// steps. Three layers: `bridge_lines` (a bridge way: structure, ship clearance, layer), `bridge_areas` (the outline of a `man_made=bridge`: its
// height, structure, support) and `steps` (a flight of steps with its tread count, incline, handrail). This file decodes a tile and reads them
// from the archive; `hint-match.ts` finds which bridge piece or flight of steps a hint belongs to. Where the file is not there, nothing is hinted
// and everything is as it was without it (`hintReader` says so once).
import { VectorTile } from '@mapbox/vector-tile';
import { PMTiles } from 'pmtiles';
import { PbfReader } from 'pbf';
import type { TileReader } from '../../data/areatiles';
import { bucketUrl } from '../../data/endpoints';
import { osmFiles } from '../../data/osmfiles';
import type { RoadHint } from '../../render/roadwidth';
import type { LngLat } from './chains';

export const HINT_SET = 'brunnel';

/** which sides a flight of steps has a handrail on: left or right as seen going up, `centre` in the middle */
export type Handrail = 'both' | 'left' | 'right' | 'center';

/** the outline of a bridge (one ring: a polygon of the tile; one outline can be many, cut at tile edges) */
export interface HintArea {
  /** OSM way or relation: 'w339201206', 'r12' (the same for all the pieces of one outline) */
  key: string;
  ring: LngLat[];
  /** the tile it was read from */
  tile: [number, number];
  height?: number;
  structure?: string;
  support?: string;
  layer?: number;
}
/** a bridge way */
export interface HintLine {
  line: LngLat[];
  structure?: string;
  /** the larger of the clearance under the deck and the one with the span closed (m) */
  clearance?: number;
  layer?: number;
}
/** a flight of steps, in the direction of the OSM way */
export interface HintStep {
  line: LngLat[];
  stepCount?: number;
  /** relative to the line's direction: 'up' climbs from its start to its end */
  incline?: 'up' | 'down';
  handrail?: Handrail | 'no';
  ramp?: boolean;
  layer?: number;
}
/** `roads`: the streets of the `roads` tiles of the same place (`features/strassen/roadhints.ts`), where there are any: the widths of the decks */
export interface HintTile { areas: HintArea[]; lines: HintLine[]; steps: HintStep[]; roads?: RoadHint[] }
/** a hint tile that is there but holds nothing (a place without any: the tile is not in the archive) */
export const NO_HINTS: HintTile = Object.freeze({ areas: [], lines: [], steps: [] }) as HintTile;

const num = (v: unknown): number | undefined => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN; return Number.isFinite(n) ? n : undefined; };
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const HANDRAILS: Record<string, Handrail | 'no'> = { both: 'both', yes: 'both', left: 'left', right: 'right', center: 'center', centre: 'center', no: 'no' };

/** Decodes a hint tile (bytes as the archive gives them, decompressed). */
export function decodeHints(data: Uint8Array, x: number, y: number, z = 14): HintTile {
  const tile = new VectorTile(new PbfReader(data));
  const out: HintTile = { areas: [], lines: [], steps: [] };
  const each = (layer: string, into: (p: Record<string, unknown>, g: { type: string; coordinates: unknown }) => void) => {
    const l = tile.layers[layer];
    for (let i = 0; l && i < l.length; i++) {
      const f = l.feature(i);
      into(f.properties, f.toGeoJSON(x, y, z).geometry as unknown as { type: string; coordinates: unknown });
    }
  };
  const lines = (g: { type: string; coordinates: unknown }): LngLat[][] =>
    (g.type === 'LineString' ? [g.coordinates as number[][]] : g.type === 'MultiLineString' ? (g.coordinates as number[][][]) : []).map((l) => l.map((c) => [c[0]!, c[1]!] as LngLat)).filter((l) => l.length >= 2);
  each('bridge_areas', (p, g) => {
    const polys = g.type === 'Polygon' ? [g.coordinates as number[][][]] : g.type === 'MultiPolygon' ? (g.coordinates as number[][][][]) : [];
    const key = `${p.osm === 'r' ? 'r' : 'w'}${p.id}`;
    for (const poly of polys) {
      if (!poly[0] || poly[0].length < 4) continue;
      out.areas.push({ key, ring: poly[0].map((c) => [c[0]!, c[1]!] as LngLat), tile: [x, y], height: num(p.height), structure: str(p.structure), support: str(p.support), layer: num(p.layer) });
    }
  });
  each('bridge_lines', (p, g) => {
    const clearance = [num(p.clearance), num(p.clearance_closed)].filter((v): v is number => v !== undefined);
    for (const line of lines(g)) out.lines.push({ line, structure: str(p.structure), clearance: clearance.length ? Math.max(...clearance) : undefined, layer: num(p.layer) });
  });
  each('steps', (p, g) => {
    const incline = p.incline === 'up' || p.incline === 'down' ? p.incline : undefined;
    for (const line of lines(g)) out.steps.push({ line, stepCount: num(p.step_count), incline, handrail: typeof p.handrail === 'string' ? HANDRAILS[p.handrail] : undefined, ramp: p.ramp ? true : undefined, layer: num(p.layer) });
  });
  // `undefined` fields are left out: a hint tile that went over a worker's postMessage and one that did not are equal
  const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter((e) => e[1] !== undefined)) as T;
  return { areas: out.areas.map(clean), lines: out.lines.map(clean), steps: out.steps.map(clean) };
}

/** where the hint tiles are read from */
export type HintReader = TileReader;

let reader: HintReader | undefined;

/** an archive's address: a test's, in development (`?<set>=<url>`), else `key` in the bucket, else the current file of the set (undefined: none) */
async function archiveUrl(set: string, key?: string): Promise<string | undefined> {
  if (import.meta.env.DEV && typeof location !== 'undefined') {
    const own = new URLSearchParams(location.search).get(set);
    if (own) return own;
  }
  const file = key ?? (await osmFiles())[set];
  return file ? bucketUrl('osm', file) : undefined;
}

/**
 * A reader of the zoom-14 archive of a set; `key`: a file that is not built with the planet (so `meta.json` does not name it), by its place in the bucket. Whether the file is there is found out once: without an entry in meta.json, or when its header
 * cannot be read (404, offline), `ready()` says false for good and nothing more is asked of the network.
 */
export function archiveReader(set: string, key?: string): TileReader {
  const archive: Promise<PMTiles | undefined> = archiveUrl(set, key).then(async (url) => {
    if (!url) return undefined;
    const pm = new PMTiles(url);
    await pm.getHeader();
    return pm;
  }).catch(() => undefined);
  return {
    ready: () => archive.then((pm) => !!pm),
    read: async (x, y) => {
      const pm = await archive;
      if (!pm) return null;
      const tile = await pm.getZxy(14, x, y);
      return tile ? new Uint8Array(tile.data) : null;
    },
  };
}

/** The reader of the hint tiles, the same for everybody. */
export const hintReader = (): HintReader => (reader ??= archiveReader(HINT_SET));

/** forgets the archive (for tests) */
export const resetHintReader = () => { reader = undefined; };
