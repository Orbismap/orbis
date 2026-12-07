// The `roads` tiles of orbis-data (zoom 14): width, lanes, parking and cycle lanes of the streets, which the OpenFreeMap tiles do not hold.
// Where the file is not there, every street keeps the width of its class. The widths are worked out in `render/roadwidth.ts`.
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { AreaTiles, type TileReader } from '../../data/areatiles';
import type { Parking, RoadHint } from '../../render/roadwidth';
import { archiveReader } from '../bruecken3d/hints';

export const ROADS_SET = 'roads';

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const PARKING = new Set(['lane', 'diagonal', 'perpendicular', 'half', 'no']);
const parking = (v: unknown) => (typeof v === 'string' && PARKING.has(v) ? (v as Parking) : undefined);
const cycle = (v: unknown) => (v === 'lane' || v === 'no' ? v : undefined);

export function decodeRoadHints(data: Uint8Array, x: number, y: number, z = 14): RoadHint[] {
  const layer = new VectorTile(new PbfReader(data)).layers[ROADS_SET];
  const out: RoadHint[] = [];
  for (let i = 0; layer && i < layer.length; i++) {
    const f = layer.feature(i);
    const p = f.properties;
    const g = f.toGeoJSON(x, y, z).geometry;
    const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    // `undefined` fields are left out
    const said = Object.fromEntries(Object.entries({
      layer: num(p.layer), width: num(p.width), lanes: num(p.lanes), lanesF: num(p.lanes_f), lanesB: num(p.lanes_b), oneway: p.oneway === 1 || p.oneway === -1 ? p.oneway : undefined,
      turn: str(p.turn), turnF: str(p.turn_f), turnB: str(p.turn_b), widthLanes: typeof p.width_lanes === 'string' ? p.width_lanes : undefined,
      parkL: parking(p.park_l), parkR: parking(p.park_r), cycleL: cycle(p.cycle_l), cycleR: cycle(p.cycle_r), unmarked: p.markings === 'no' ? true : undefined,
    }).filter((e) => e[1] !== undefined));
    for (const line of lines) if (line.length >= 2) out.push({ ...said, highway: String(p.highway), line: line.map((c) => [c[0]!, c[1]!]) });
  }
  return out;
}

export class RoadHintSource extends AreaTiles<RoadHint[]> {
  constructor(reader: TileReader = archiveReader(ROADS_SET)) { super(reader, decodeRoadHints, []); }
}
