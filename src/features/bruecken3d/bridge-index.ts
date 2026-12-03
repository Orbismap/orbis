// The tiles the bridge source works on and what is made of them: decoded tiles by key, and the groups of their bridges, kept while the set of tiles
// stays the same (a scan after the view moved only selects from them). Runs in a worker (`bridges.worker.ts`), or inline where there are none.
import type { Box } from '../../map/view-reach';
import { groupTiles, scanGroups, type BridgeScan, type LoadedTile, type TileGroups } from './source';
import { decodeTile, tileKey, type TileSink } from './tiles';

export class BridgeIndex implements TileSink {
  private tiles = new Map<string, LoadedTile>();
  private memo: { key: string; groups: TileGroups } | undefined;

  /** takes a tile (its bytes as the server gave them; null: there is none) */
  add(x: number, y: number, bytes: Uint8Array | null): void {
    this.tiles.set(tileKey(x, y), { x, y, data: bytes ? decodeTile(bytes, x, y) : { bridges: [], ground: [], water: [], waterway: [] } });
  }

  drop(keys: string[]): void { for (const k of keys) this.tiles.delete(k); }

  /** The scan for a box (`scanGroups`); the groups are made again only when tiles came or went. */
  scan(box: Box): BridgeScan {
    const key = [...this.tiles.keys()].sort().join(' ');
    if (this.memo?.key !== key) this.memo = { key, groups: groupTiles([...this.tiles.values()]) };
    return scanGroups(this.memo.groups, box);
  }
}
