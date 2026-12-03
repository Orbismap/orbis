// What MapLibre draws on the decks: the road, the kerb, the footway and the centre line of every solved bridge piece, as lines with a height profile.
// The stage builds the volumes (slab, parapets, piers, ramp walls); a line is the base's (`layers/verkehr/strassenmarkierungen.ts` draws these with the
// layers it has for the flat bridges, `line-elevation-profile` on top, written from the heights here by `ext/profile-codec.ts`). Pure: pieces in, lines out.
//
// One line per piece, the ramps up to it included: the ramp on the road beyond a raised end is part of the same line, so the profile is one run with no
// jump where the road meets the deck. A link between two decks (a short stretch of road between two bridges) belongs to the first piece that built it.
import type { BridgeSample, DeckLine, DeckLines } from '../../ext/types';
import type { XY } from './deck';
import type { Piece } from './scene';

/** a road that leaves a deck end: its points from the deck end outwards, in local metres, and the height of the surface at each */
export interface Tail { end: 0 | 1; p: readonly XY[]; z: readonly number[] }

/** the grid the base writes the profile on, in degrees (1e-7): the vertices are snapped to it, so the line and its profile are the same points */
const GRID = 1e-7;
const snap = (deg: number) => Math.round(deg / GRID) * GRID;

/** points closer than this are one (m): a segment of no length gives the map nothing to place a height on */
const SAME_M = 0.02;
/** a ramp's first point this close to the deck's end is that end (m) */
const AT_END_M = 0.3;

/** the level of the road tiles for a bridge layer: 1, or 2 for a bridge over a bridge (`levelOf` of the roads layer) */
export const levelOfLayer = (layer: number) => Math.max(1, Math.min(2, Math.round(layer) || 1));

/**
 * The line of a piece with its ramps: ramp at the start (turned round so that it runs towards the deck), the deck, ramp at the end. Each is a point
 * with a height; the point where a ramp meets the deck is not there twice.
 */
export function pieceRun(pc: Pick<Piece, 'p' | 'z'>, tails: readonly Tail[]): { p: XY[]; z: number[] } {
  const p: XY[] = [], z: number[] = [];
  const first = tails.find((t) => t.end === 0), last = tails.find((t) => t.end === 1);
  if (first) {
    // from the foot of the ramp up to (not including) the deck's first point, unless the ramp's own first point is a hair off it
    const near = Math.hypot(first.p[0]![0] - pc.p[0]![0], first.p[0]![1] - pc.p[0]![1]) < AT_END_M;
    for (let i = first.p.length - 1; i >= (near ? 1 : 0); i--) { p.push(first.p[i]!); z.push(first.z[i]!); }
  }
  pc.p.forEach((q, i) => { p.push(q); z.push(pc.z[i]!); });
  if (last) {
    const near = Math.hypot(last.p[0]![0] - pc.p[pc.p.length - 1]![0], last.p[0]![1] - pc.p[pc.p.length - 1]![1]) < AT_END_M;
    for (let i = near ? 1 : 0; i < last.p.length; i++) { p.push(last.p[i]!); z.push(last.z[i]!); }
  }
  return { p, z };
}

/** a run in local metres as a line on the profile's grid: the vertices snapped, vertices that fall together one (the higher height wins: a ramp meeting the deck) */
export function snapRun(p: readonly XY[], z: readonly number[], fromLocal: (p: XY) => [number, number]): { line: [number, number][]; z: number[] } {
  const line: [number, number][] = [], heights: number[] = [];
  p.forEach((q, i) => {
    const [lng, lat] = fromLocal(q);
    const c: [number, number] = [snap(lng), snap(lat)];
    const before = line[line.length - 1];
    if (before && Math.hypot((c[0] - before[0]) * 111_200 * Math.cos((c[1] * Math.PI) / 180), (c[1] - before[1]) * 111_200) < SAME_M) {
      // the same place twice: the higher surface is the deck's (a ramp meeting it)
      heights[heights.length - 1] = Math.max(heights[heights.length - 1]!, z[i]!);
      return;
    }
    line.push(c);
    heights.push(z[i]!);
  });
  return { line, z: heights };
}

/**
 * The lines of a build: one for every road or footway piece (a railway is not drawn by the map), with the ramps it has in `tails` (by piece index).
 * `fromLocal`: local metres to [lng, lat]. The vertices are snapped to the 1e-7 degree grid of the profile.
 */
export function deckLines(pieces: readonly Piece[], tails: ReadonlyMap<number, readonly Tail[]>, fromLocal: (p: XY) => [number, number]): DeckLines {
  const lines: DeckLine[] = [];
  pieces.forEach((pc, k) => {
    if (pc.b.kind === 'rail') return;
    const run = pieceRun(pc, tails.get(k) ?? []);
    const { line, z } = snapRun(run.p, run.z, fromLocal);
    if (line.length < 2) return;
    lines.push({
      id: pc.b.id, group: pc.b.group, line, z, kind: pc.b.kind === 'path' ? 'path' : 'road', width: pc.b.widthM, mid: pc.b.kind === 'road' ? pc.b.mid : '', level: levelOfLayer(pc.b.layer), ...(pc.b.kind === 'path' && pc.b.cycle ? { cycle: true } : {}),
    });
  });
  const groups = [...new Set(pieces.map((pc) => pc.b.group))].sort();
  return { lines, groups, tunnels: [] };
}

/** The line of a tunnel's road (level -1): from portal to portal under the terrain, null for a railway (the map draws none) or a line too short to carry a profile. */
export function tunnelLine(b: Pick<BridgeSample, 'id' | 'group' | 'kind' | 'widthM'>, p: readonly XY[], z: readonly number[], fromLocal: (p: XY) => [number, number]): DeckLine | null {
  if (b.kind === 'rail') return null;
  const { line, z: heights } = snapRun(p, z, fromLocal);
  return line.length < 2 ? null : { id: b.id, group: b.group, line, z: heights, kind: 'road', width: b.widthM, mid: '', level: -1 };
}

/** The line of a flight of steps (level 0) on its treads: `z` at every vertex of `p`. */
export function stepsLine(id: string, width: number, p: readonly XY[], z: readonly number[], fromLocal: (p: XY) => [number, number]): DeckLine | null {
  const { line, z: heights } = snapRun(p, z, fromLocal);
  return line.length < 2 ? null : { id, group: '', line, z: heights, kind: 'steps', width, mid: '', level: 0 };
}
