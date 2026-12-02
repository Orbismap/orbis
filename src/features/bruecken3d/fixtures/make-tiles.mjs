// Builds the vector tile fixtures of this folder (see README.md). Usage: node make-tiles.mjs <download dir> <out dir>
// <download dir> holds <x>-<y>.pbf (OpenFreeMap zoom 14, as served, decompressed) for the 3x3 tiles. Only the layers the bridges read are kept,
// copied byte for byte, and the tiles are gzipped.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const [dl, out] = process.argv.slice(2);
const KEEP = new Set(['transportation', 'water', 'waterway']);

for (const f of readdirSync(dl).filter((n) => n.endsWith('.pbf'))) {
  // a vector tile is a list of layers (field 3, length delimited; the name is the first field of a layer)
  const src = readFileSync(`${dl}/${f}`);
  let pos = 0;
  const varint = () => { let v = 0, shift = 0, b; do { b = src[pos++]; v += (b & 127) * 2 ** shift; shift += 7; } while (b & 128); return v; };
  const kept = [];
  while (pos < src.length) {
    const from = pos, tag = varint();
    if (tag >> 3 !== 3 || (tag & 7) !== 2) throw new Error(`unexpected field ${tag >> 3} in ${f}`);
    const len = varint(), start = pos;
    varint(); // the tag of the name
    const nameLength = varint();
    const name = src.subarray(pos, pos + nameLength).toString();
    pos = start + len;
    if (KEEP.has(name)) kept.push(src.subarray(from, pos));
  }
  writeFileSync(`${out}/${f}.gz`, gzipSync(Buffer.concat(kept), { level: 9 }));
}
