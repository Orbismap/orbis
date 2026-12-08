// Every vector tile carries its roads a little beyond its own edge (the buffer), so the same road arrives from both neighbours, cut at
// different places and quantised differently: centre lines, arrows and footways came out twice. Here each tile keeps only what lies in its
// own square, and the two halves are brought together again at the border.
import { tileBox } from '../map/shape-dem';
import { clipLine, type XY } from './roadgeom';

/** [z, x, y] */
export type TileId = readonly [number, number, number];

/** the two halves of a line cut at a tile border lie this close together (m): the tiles' grid and their simplification */
export const SEAM_M = 1.5;

/**
 * The squares each tile answers for: its own, without what a finer tile that is there too covers (a parent tile stays on the map while its
 * children load, and a tilted view mixes zoom levels).
 */
export function ownSquares(tiles: readonly TileId[]): (tile: TileId) => TileId[] {
  const there = new Set(tiles.map((t) => t.join('/')));
  const above = new Set<string>();
  for (const [z, x, y] of tiles) for (let d = 1; d <= z; d++) above.add(`${z - d}/${x >> d}/${y >> d}`);
  const split = ([z, x, y]: TileId): TileId[] => {
    if (!above.has(`${z}/${x}/${y}`)) return [[z, x, y]];
    const children: TileId[] = [[z + 1, 2 * x, 2 * y], [z + 1, 2 * x + 1, 2 * y], [z + 1, 2 * x, 2 * y + 1], [z + 1, 2 * x + 1, 2 * y + 1]];
    return children.flatMap((c) => (there.has(c.join('/')) ? [] : split(c)));
  };
  return split;
}

/** The parts of a line (longitude, latitude) within the squares; `cut` names the ends made at a square's edge. */
export function clipToSquares(coords: readonly number[][], squares: readonly TileId[]): { line: XY[]; cut: XY[] }[] {
  return squares.flatMap(([z, x, y]) => clipLine(coords as XY[], tileBox(z, x, y)).map((p) => ({ line: p.line, cut: p.open })));
}

/** Moves the cut ends of lines of one kind that lie within `SEAM_M` of each other (metres) onto one point, so that the pieces join. */
export function closeSeams(ends: readonly { line: XY[]; at: 'first' | 'last'; kind: string }[]): void {
  const cells = new Map<string, XY[]>();
  for (const { line, at, kind } of ends) {
    const i = at === 'first' ? 0 : line.length - 1;
    const p = line[i]!;
    const cx = Math.floor(p[0] / SEAM_M), cy = Math.floor(p[1] / SEAM_M);
    let best: XY | undefined, bd = SEAM_M;
    for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (const q of cells.get(`${kind}|${x},${y}`) ?? []) {
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d <= bd) { bd = d; best = q; }
    }
    if (best) { line[i] = best; continue; }
    const k = `${kind}|${cx},${cy}`, list = cells.get(k);
    if (list) list.push(p); else cells.set(k, [p]);
  }
}
