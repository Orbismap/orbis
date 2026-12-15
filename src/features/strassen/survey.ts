// The surveyed streets (`strassen/berlin-2014.pmtiles` of the bucket `orbis-osm`, zoom 14, built by tools/markings from the Berlin street survey): measured carriageway,
// painted lines, arrows, zebra bars and hatching. `render/roadsurvey.ts` puts them into the road network. Where the file is not there, or a place was not
// surveyed, the network is as it was. In development: `?markings=/devdata/markings/berlin.pmtiles`.
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { AreaTiles, type TileReader } from '../../data/areatiles';
import type { Box } from '../../map/view-reach';
import { MARK_PATTERN, type MarkKind } from '../../render/roadmarks';
import { NO_SURVEY, type SurveyTile } from '../../render/roadsurvey';
import { archiveReader } from '../bruecken3d/hints';

export const SURVEY_SET = 'markings';
/** a survey is made once: the file has a fixed place, outside what the monthly planet build replaces */
const SURVEY_KEY = 'strassen/berlin-2014.pmtiles';

export function decodeSurvey(data: Uint8Array, x: number, y: number, z = 14): SurveyTile {
  const tile = new VectorTile(new PbfReader(data));
  const out: SurveyTile = { areas: [], marks: [], arrows: [], stripes: [] };
  for (const name of ['area', 'mark', 'arrow', 'stripe'] as const) {
    const layer = tile.layers[name];
    for (let i = 0; layer && i < layer.length; i++) {
      const f = layer.feature(i);
      const g = f.toGeoJSON(x, y, z).geometry;
      const k = String(f.properties.k);
      if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
        const polygons = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
        if (name === 'area') out.areas.push(...polygons);
        else if (name === 'stripe') out.stripes.push(polygons.map((p) => p[0]!));
      } else if (g.type === 'LineString' || g.type === 'MultiLineString') {
        if (name === 'mark' && k in MARK_PATTERN) for (const line of g.type === 'LineString' ? [g.coordinates] : g.coordinates) out.marks.push({ k: k as MarkKind, line });
      } else if (g.type === 'Point' && name === 'arrow') out.arrows.push({ k, rot: Number(f.properties.rot) || 0, at: g.coordinates });
    }
  }
  return out;
}

export class SurveySource extends AreaTiles<SurveyTile> {
  constructor(reader: TileReader = archiveReader(SURVEY_SET, SURVEY_KEY)) { super(reader, decodeSurvey, NO_SURVEY); }

  /** what was surveyed in a box, as one */
  async inBox(box: Box): Promise<SurveyTile> {
    const touches = (pts: readonly number[][]) => {
      let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
      for (const [x, y] of pts) { w = Math.min(w, x!); s = Math.min(s, y!); e = Math.max(e, x!); n = Math.max(n, y!); }
      return w <= box[2] && e >= box[0] && s <= box[3] && n >= box[1];
    };
    const tiles = await this.around(box);
    return {
      areas: tiles.flatMap((t) => t.areas.filter((a) => touches(a[0]!))),
      marks: tiles.flatMap((t) => t.marks.filter((m) => touches(m.line))),
      arrows: tiles.flatMap((t) => t.arrows.filter((a) => touches([a.at]))),
      stripes: tiles.flatMap((t) => t.stripes.filter((b) => b.length > 0 && touches(b[0]!))),
    };
  }
}
