// Builds the elevation fixtures of this folder (see README.md). Usage: node make-elevation.mjs <download dir> <out dir>
// <download dir> holds <x>-<y>.webp (Mapterhorn zoom 14, Terrarium, 512 px) for the 3x3 tiles. Needs python3 with Pillow (webp is not decoded in node).
import { execFileSync } from 'node:child_process';
import { readdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const [dl, out] = process.argv.slice(2);
// Terrarium (r * 256 + g + b / 256 - 32768 m) as Int16 centimetres, little endian, 512 x 512 values row by row
const py = `
import struct, sys
from PIL import Image
d = Image.open(sys.argv[1]).convert('RGB').resize((512, 512), Image.NEAREST).tobytes()
sys.stdout.buffer.write(b''.join(struct.pack('<h', round((d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768) * 100)) for i in range(0, len(d), 3)))
`;
for (const f of readdirSync(dl).filter((n) => n.endsWith('.webp'))) {
  const raw = execFileSync('python3', ['-I', '-c', py, `${dl}/${f}`], { maxBuffer: 1 << 26 });
  writeFileSync(`${out}/${f.replace('.webp', '.dem.gz')}`, gzipSync(raw, { level: 9 }));
}
