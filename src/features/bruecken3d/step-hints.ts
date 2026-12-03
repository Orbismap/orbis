// The hint tiles for the steps of the street network (`layers/verkehr/strassenmarkierungen.ts`): read on the main thread (a tile is a few KB), for the
// zoom-14 tiles around the part of the network that is sent to the stage. The network is sent when they are there (or known not to be: no hint
// file, a place without), so what the steps get does not depend on the order the tiles came in.
import { tileOf } from '../../data/tilePoints';
import type { Box } from '../../map/view-reach';
import { decodeHints, hintReader, NO_HINTS, type HintReader, type HintTile } from './hints';

/** most hint tiles kept decoded */
const KEEP = 64;
/** the box is widened by this (degrees, some 55 m) before the tiles are chosen: a flight at its edge is matched with the hints beyond it */
const PAD_DEG = 0.0005;

export class StepHintSource {
  private tiles = new Map<string, HintTile>();
  private inflight = new Map<string, Promise<HintTile | undefined>>();
  constructor(private reader: HintReader = hintReader()) {}

  /** the hint tiles around a box, when they are loaded: none where the hint file does not exist (nothing is read then, apart from asking that once) */
  async around(box: Box): Promise<HintTile[]> {
    if (!(await this.reader.ready())) return [];
    const [x0, y1] = tileOf(box[0] - PAD_DEG, box[1] - PAD_DEG, 14), [x1, y0] = tileOf(box[2] + PAD_DEG, box[3] + PAD_DEG, 14);
    const want: [number, number][] = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) want.push([x, y]);
    // a view this wide has no steps worth drawing (the network is built from zoom 15.2 on): leave it to the next one
    if (want.length > 30) return [];
    const loaded = await Promise.all(want.map(([x, y]) => this.tile(x, y)));
    return loaded.filter((t): t is HintTile => !!t);
  }

  private tile(x: number, y: number): Promise<HintTile | undefined> {
    const key = `${x}/${y}`;
    const have = this.tiles.get(key);
    if (have) { this.tiles.delete(key); this.tiles.set(key, have); return Promise.resolve(have); }
    const running = this.inflight.get(key);
    if (running) return running;
    // a tile that cannot be read is taken as one without hints for now, and read again the next time
    const p = this.reader.read(x, y).then((bytes) => {
      const t = bytes ? decodeHints(bytes, x, y) : NO_HINTS;
      this.tiles.set(key, t);
      if (this.tiles.size > KEEP) this.tiles.delete(this.tiles.keys().next().value!);
      return t;
    }, () => undefined).finally(() => { this.inflight.delete(key); });
    this.inflight.set(key, p);
    return p;
  }
}
