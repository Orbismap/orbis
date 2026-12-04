// Reads the indoor tiles and builds the plans off the main thread: decoding and merging a station takes a few hundred milliseconds.
import { PMTiles } from 'pmtiles';
import type { IndoorReply, IndoorRequest } from './protocol';
import { IndoorSource, INDOOR_ZOOM } from './source';

let source: IndoorSource | undefined;
let warming = 0;

const warm = () => {
  clearTimeout(warming);
  warming = self.setTimeout(() => { if (source?.warm()) warm(); }, 60);
};

async function answer(m: IndoorRequest) {
  if (m.op === 'open') {
    const archive = new PMTiles(m.url);
    // fails here when there is no such file, not at the first look
    await archive.getHeader();
    source = new IndoorSource(async (x, y) => {
      const tile = await archive.getZxy(INDOOR_ZOOM, x, y);
      return tile ? new Uint8Array(tile.data) : null;
    });
    return null;
  }
  if (!source) throw new Error('no archive');
  if (m.op === 'look') return source.look(m.at);
  const scene = source.scene(m.key, m.level);
  warm();
  return scene;
}

self.onmessage = (e: MessageEvent<IndoorRequest>) => {
  const { id } = e.data;
  answer(e.data).then(
    (result) => self.postMessage({ id, ok: true, result } satisfies IndoorReply),
    (error) => self.postMessage({ id, ok: false, error: String(error) } satisfies IndoorReply),
  );
};
