// Builds the hint tile fixtures of hints/ (see README.md). Usage: node make-hints.mjs <brunnel.pmtiles> <out dir>
// Reads the nine zoom-14 tiles of the fixtures (x 8800 to 8802, y 5372 to 5374) from a local copy of the `brunnel` PMTiles (orbis-data) and writes
// each as <x>-<y>.pbf.gz (the tile as the archive holds it, decompressed and gzipped again). A tile the archive has none of is not written.
import { closeSync, openSync, readSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { PMTiles } from 'pmtiles';

const [file, out] = process.argv.slice(2);
const fd = openSync(file, 'r');
const source = {
  getKey: () => file,
  getBytes: async (offset, length) => { const b = Buffer.alloc(length); readSync(fd, b, 0, length, offset); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + length) }; },
};
const pm = new PMTiles(source);
for (const x of [8800, 8801, 8802]) {
  for (const y of [5372, 5373, 5374]) {
    const tile = await pm.getZxy(14, x, y);
    if (!tile) { console.log(`${x}-${y}: none`); continue; }
    writeFileSync(`${out}/${x}-${y}.pbf.gz`, gzipSync(Buffer.from(tile.data), { level: 9 }));
    console.log(`${x}-${y}: ${tile.data.byteLength} bytes`);
  }
}
closeSync(fd);
