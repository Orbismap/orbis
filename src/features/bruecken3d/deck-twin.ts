// The roads of the bridges as MapLibre draws them under Orbis Pro: the decks the extension has solved (`DeckLines`, `ext/types`) go to GeoJSON sources, and the
// layers of the flat bridges (`strassenmarkierungen`) get a TWIN each, with the same paint and layout, the same filter, and `line-elevation-profile`.
// The twin is derived from the layer it replaces (`deckTwin`), never written a second time: whatever the flat layer looks like, the twin looks like it.
// Pure: no map in here.
import type { LayerSpecification } from 'maplibre-gl';
import { lineProfile, profileHeightAt, type ProfileRun } from '../../ext/profile-codec';
import type { DeckLines } from '../../ext/types';

/** the property that carries the profile of a feature (`line-elevation-profile`, `symbol-elevation-profile`) */
export const ELEVATION_PROP = 'elevation';
const ELEVATION: unknown[] = ['get', ELEVATION_PROP];

type Coords = number[][][][];
type Fc = { type: 'FeatureCollection'; features: { type: 'Feature'; geometry: { type: 'LineString'; coordinates: [number, number][] }; properties: Record<string, unknown> }[] };

/**
 * The deck lines as the features of the two twin sources: roads (the carriageway and kerb of a road, the surface of a footway) and marks (the centre lines).
 * The properties are those of the flat sources (`render/roadnet.ts`: `cls`, `rank`, `w`, `mid`, `lv`, `pth`, `br`), so the layers of the flat bridges can be
 * used as they are; `elevation` is the profile in the fork's format.
 */
export function deckFeatures(lines: DeckLines | null): { roads: Fc; marks: Fc } {
  const roads: Fc['features'] = [], marks: Fc['features'] = [];
  for (const l of lines?.lines ?? []) {
    const profile = lineProfile(l.line, l.z);
    if (!profile) continue;
    const steps = l.kind === 'steps', path = l.kind === 'path' || steps;
    // `br`: on a bridge (the flat bridge layers read it); a tunnel (level -1) and steps (level 0) are not
    const base = { lv: l.level, br: l.level >= 1 ? 1 : 0 };
    roads.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: l.line }, properties: { ...base, cls: steps ? 'steps' : l.cycle ? 'cycle' : path ? 'foot' : 'primary', rank: path ? 0 : 5, w: l.width, mid: '', ow: 0, pth: path ? 1 : 0, [ELEVATION_PROP]: profile } });
    if (l.mid) marks.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: l.line }, properties: { ...base, mid: l.mid, [ELEVATION_PROP]: profile } });
  }
  return { roads: { type: 'FeatureCollection', features: roads }, marks: { type: 'FeatureCollection', features: marks } };
}

/**
 * The twin of a flat line layer: the same spec (but flat ends: a round cap would overhang the flat road at a bridge end) (paint, layout, filter, zoom range) on another source and with the profile of the feature; its id is the
 * flat layer's with `.deck`. Null for a layer that is not a line, or that reads a source without a twin.
 */
/** the layout every layer on the deck lines has: the profile of the feature, flat ends (a round cap would overhang the flat road at a bridge end), the joins as they were */
export const deckLayout = (layout: unknown) => ({ ...(layout as object), 'line-cap': 'butt', 'line-elevation-profile': ELEVATION });

/** A line layer written for the deck lines alone (the kerb of a bridge, whose flat copy is a fill): given the layout of every twin, so it cannot drift from them. */
export function deckOnly(spec: LayerSpecification): LayerSpecification {
  return { ...spec, layout: deckLayout(spec.layout) } as unknown as LayerSpecification;
}

export function deckTwin(spec: LayerSpecification, sources: Readonly<Record<string, string>>, paint?: Readonly<Record<string, unknown>>): LayerSpecification | null {
  if (spec.type !== 'line') return null;
  const source = sources[spec.source as string];
  if (!source) return null;
  return { ...spec, id: `${spec.id}.deck`, source, layout: deckLayout(spec.layout), ...(paint ? { paint: { ...(spec.paint as object), ...paint } } : {}) } as unknown as LayerSpecification;
}

/** The twin of a road label layer of the basemap (`transportation_name`): the same label, on the features of `source` (which carry the label's properties and a profile). */
export function labelTwin(spec: LayerSpecification, source: string): LayerSpecification | null {
  if (spec.type !== 'symbol' || (spec as { 'source-layer'?: string })['source-layer'] !== 'transportation_name') return null;
  const layout = spec.layout as { 'symbol-placement'?: string; visibility?: string } | undefined;
  if (layout?.['symbol-placement'] !== 'line' || layout.visibility === 'none') return null;
  const { 'source-layer': _drop, ...rest } = spec as unknown as Record<string, unknown>;
  return { ...rest, id: `${spec.id}.deck`, source, layout: { ...(spec.layout as object), 'symbol-elevation-profile': ELEVATION } } as unknown as LayerSpecification;
}

/**
 * Which flat bridges step aside, from the groups the extension has the lines of and the corridors of the groups the base published: the corridors of the
 * covered groups, and whether that is every group of the view (`complete`: whole layers may then be muted). Null: nothing is covered.
 */
export function coverOf(lines: DeckLines | null, footprints: { byGroup: ReadonlyMap<string, Coords>; whole: boolean } | null): { footprint: Coords; complete: boolean } | null {
  if (!lines || !footprints) return null;
  const have = new Set(lines.groups);
  const footprint: Coords = [];
  for (const [g, f] of footprints.byGroup) if (have.has(g)) footprint.push(...f);
  if (!footprint.length) return null;
  return { footprint, complete: footprints.whole && [...footprints.byGroup.keys()].every((g) => have.has(g)) };
}

/**
 * Which flat tunnels step aside, from the tunnels the extension has lines of and the corridors of the tunnels the base published: the corridors of the covered
 * tunnels, and whether that is every tunnel of the view (`complete`: nothing is left out, that the extension does not model: whole layers may then be muted).
 */
export function coverOfTunnels(lines: DeckLines | null, footprints: { byId: ReadonlyMap<string, Coords>; whole: boolean } | null): { footprint: Coords; complete: boolean } | null {
  if (!lines || !footprints) return null;
  const have = new Set(lines.tunnels);
  const footprint: Coords = [];
  for (const [id, f] of footprints.byId) if (have.has(id)) footprint.push(...f);
  if (!footprint.length) return null;
  return { footprint, complete: footprints.whole && [...footprints.byId.keys()].every((id) => have.has(id)) };
}

/** the line with points added so that none is further than `stepM` metres from the next (straight between them) */
export function densifyLine(line: readonly (readonly [number, number])[], stepM: number): [number, number][] {
  const out: [number, number][] = [];
  line.forEach(([lng, lat], i) => {
    if (i) {
      const [pl, pa] = line[i - 1]!;
      const d = Math.hypot((lng - pl) * 111_200 * Math.cos((lat * Math.PI) / 180), (lat - pa) * 111_200);
      const n = Math.max(1, Math.ceil(d / stepM));
      for (let k = 1; k < n; k++) out.push([pl + ((lng - pl) * k) / n, pa + ((lat - pa) * k) / n]);
    }
    out.push([lng, lat]);
  });
  return out;
}

/** The profile of a label's line: the line densified (a label sits along it wherever it is placed), the heights read from the deck lines; the points that lie on none are left out, null where none does. */
export function labelProfile(line: readonly (readonly [number, number])[], heightAt: (lng: number, lat: number) => number | undefined, stepM = 10): string | null {
  const z: number[] = [], pts: [number, number][] = [];
  for (const [lng, lat] of densifyLine(line, stepM)) {
    const h = heightAt(lng, lat);
    if (h === undefined) continue;
    pts.push([lng, lat]);
    z.push(h);
  }
  return lineProfile(pts, z);
}

/** how far from a deck line a label's point may be and still sit on the deck (m) */
const LABEL_REACH_M = 12;

/** The lines of the decks as runs of the codec (heights read straight off them; a tunnel's and a flight's lines are no deck). */
export const deckRuns = (lines: DeckLines): ProfileRun[] => lines.lines.filter((l) => l.level >= 1).map((l) => ({ points: l.line.map(([lng, lat], i) => ({ lng, lat, z: l.z[i]! })) }));

type LabelIn = { geometry: { type: string; coordinates: unknown }; properties: Record<string, unknown> | null };

/**
 * The labels of the roads on bridges (the features of `transportation_name` with `brunnel=bridge`) as features of the label source: the label's own
 * properties (so the label layer of the basemap reads them as it reads the tiles) and the profile of its line from the deck lines it lies on. A label
 * that lies on none is left out; the same label from two tiles (a tile edge cuts it) is once.
 */
export function labelFeatures(features: readonly LabelIn[], lines: DeckLines | null): { type: 'FeatureCollection'; features: unknown[] } {
  const out: unknown[] = [];
  if (!lines?.lines.length) return { type: 'FeatureCollection', features: out };
  const runs = deckRuns(lines);
  const heightAt = (lng: number, lat: number) => profileHeightAt(runs, lng, lat, LABEL_REACH_M);
  const seen = new Set<string>();
  for (const f of features) {
    const g = f.geometry;
    const parts = g.type === 'LineString' ? [g.coordinates as [number, number][]] : g.type === 'MultiLineString' ? (g.coordinates as [number, number][][]) : [];
    for (const line of parts) {
      if (line.length < 2) continue;
      const key = `${JSON.stringify(f.properties)}|${line[0]!.join(',')}|${line[line.length - 1]!.join(',')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const profile = labelProfile(line, heightAt);
      if (profile) out.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: line }, properties: { ...f.properties, [ELEVATION_PROP]: profile } });
    }
  }
  return { type: 'FeatureCollection', features: out };
}
