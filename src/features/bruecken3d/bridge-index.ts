// The tiles the bridge source works on and what is made of them: decoded tiles by key, and the groups of their bridges, kept while the set of tiles
// stays the same (a scan after the view moved only selects from them). Runs in a worker (`bridges.worker.ts`), or inline where there are none.
import type { Box } from '../../map/view-reach';
import { groupTiles, scanGroups, type BridgeScan, type LoadedTile, type TileGroups } from './source';
import { decodeRoadHints } from '../strassen/roadhints';
import { decodeHints, NO_HINTS, type HintTile } from './hints';
import { decodeTile, tileKey, type TileSink } from './tiles';

export class BridgeIndex implements TileSink {
  private tiles = new Map<string, LoadedTile>();
  private hints = new Map<string, HintTile>();
  /** whether there are hint tiles at all: then a tile counts as loaded only with its hint tile (`LoadedTile.hints`) */
  private hinted = false;
  /** counts the hint tiles taken: one that replaces an earlier one (a late retry) changes what the groups are made of, though the set of keys stays */
  private hintRev = 0;
  private memo: { key: string; groups: TileGroups } | undefined;

  /** takes a tile (its bytes as the server gave them; null: there is none) */
  add(x: number, y: number, bytes: Uint8Array | null): void {
    this.tiles.set(tileKey(x, y), { x, y, data: bytes ? decodeTile(bytes, x, y) : { bridges: [], ground: [], water: [], waterway: [] } });
  }

  /** says whether there are hint tiles (`hints.ts`); said before the first tile is added */
  useHints(on: boolean): void { this.hinted = on; this.memo = undefined; }

  /** takes the hint tile of a place (null: there is none), with the streets of the `roads` tile where there is one */
  addHints(x: number, y: number, bytes: Uint8Array | null, roads?: Uint8Array | null): void {
    this.hintRev++;
    const tile = bytes ? decodeHints(bytes, x, y) : NO_HINTS;
    const streets = roads ? decodeRoadHints(roads, x, y) : [];
    this.hints.set(tileKey(x, y), streets.length ? { ...tile, roads: streets } : tile);
  }

  drop(keys: string[]): void { for (const k of keys) { this.tiles.delete(k); this.hints.delete(k); } }

  /** The scan for a box (`scanGroups`); the groups are made again only when tiles came or went. */
  scan(box: Box): BridgeScan {
    const key = [...this.tiles.keys()].sort().join(' ') + (this.hinted ? `|${[...this.hints.keys()].sort().join(' ')}#${this.hintRev}` : '');
    if (this.memo?.key !== key) {
      const all = [...this.tiles].map(([k, t]): LoadedTile => (this.hinted ? { ...t, hints: this.hints.get(k) ?? null } : t));
      this.memo = { key, groups: groupTiles(all) };
    }
    return scanGroups(this.memo.groups, box);
  }
}
