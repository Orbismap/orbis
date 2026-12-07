// Small zoom-14 tiles of an archive of our own, read on the main thread for the area around a view and kept decoded.
import type { Box } from '../map/view-reach';
import { tileOf } from './tilePoints';

/** where the tiles are read from (null: there is no such tile, a place without anything) */
export interface TileReader {
  /** whether the file exists at all; decided once */
  ready(): Promise<boolean>;
  /** the bytes of a zoom-14 tile, decompressed; rejects when it could not be read (tried again later) */
  read(x: number, y: number): Promise<Uint8Array | null>;
}

/** most tiles kept decoded */
const KEEP = 64;
/** the box is widened by this (degrees, some 55 m): what lies at its edge is matched with what is beyond it */
const PAD_DEG = 0.0005;
/** a view of more tiles than this is too wide to be worth it: left to the next one */
const MOST = 30;

export class AreaTiles<T> {
  private tiles = new Map<string, T>();
  private inflight = new Map<string, Promise<T | undefined>>();
  constructor(private reader: TileReader, private decode: (bytes: Uint8Array, x: number, y: number) => T, private empty: T) {}

  /** the tiles around a box, when they are loaded: none where the file does not exist (nothing is read then, apart from asking that once) */
  async around(box: Box): Promise<T[]> {
    if (!(await this.reader.ready())) return [];
    const [x0, y1] = tileOf(box[0] - PAD_DEG, box[1] - PAD_DEG, 14), [x1, y0] = tileOf(box[2] + PAD_DEG, box[3] + PAD_DEG, 14);
    const want: [number, number][] = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) want.push([x, y]);
    if (want.length > MOST) return [];
    const loaded = await Promise.all(want.map(([x, y]) => this.tile(x, y)));
    return loaded.filter((t) => t !== undefined) as T[];
  }

  private tile(x: number, y: number): Promise<T | undefined> {
    const key = `${x}/${y}`;
    const have = this.tiles.get(key);
    if (have !== undefined) { this.tiles.delete(key); this.tiles.set(key, have); return Promise.resolve(have); }
    const running = this.inflight.get(key);
    if (running) return running;
    // a tile that cannot be read is taken as one with nothing for now, and read again the next time
    const p = this.reader.read(x, y).then((bytes) => {
      const t = bytes ? this.decode(bytes, x, y) : this.empty;
      this.tiles.set(key, t);
      if (this.tiles.size > KEEP) this.tiles.delete(this.tiles.keys().next().value!);
      return t;
    }, () => undefined).finally(() => { this.inflight.delete(key); });
    this.inflight.set(key, p);
    return p;
  }
}
