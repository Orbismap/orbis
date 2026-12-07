// A tool, not a test (skipped without the variable): builds the streets of a dump of the debug view (`__strassen.dump()`) on flat ground and draws them from
// above into a PNG, junction outlines in yellow, forks in magenta. See docs/STRASSEN-DEBUG.md.
//   STREETS_DUMP=/path/dump.json [STREETS_PNG=/path/out.png] [STREETS_SPAN=80] pnpm exec vitest run src/pro/bruecken/render.tool
import { readFileSync, writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { describe, it } from 'vitest';
import type { RoadNetSample } from '../../ext/types';
import { DEFAULT_PALETTE, type XY } from './deck';
import { buildScene, localFrame } from './scene';

const SIZE = 1000;

function png(rgb: Uint8Array): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(SIZE, 0);
  head.writeUInt32BE(SIZE, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc(SIZE * (SIZE * 3 + 1));
  for (let y = 0; y < SIZE; y++) rows.set(rgb.subarray(y * SIZE * 3, (y + 1) * SIZE * 3), y * (SIZE * 3 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

describe.skipIf(!process.env.STREETS_DUMP)('the streets of a dump from above', () => {
  it('are drawn', () => {
    const dump = JSON.parse(readFileSync(process.env.STREETS_DUMP!, 'utf8')) as {
      origin: [number, number];
      roads: [string, number, number, number, number, '' | 'a', XY[]][];
      marks: ['a', number, number, XY[]][];
      zebras: [number, number, XY[][]][];
    };
    const { fromLocal } = localFrame(dump.origin);
    const line = (p: XY[]) => p.map(fromLocal);
    const net: RoadNetSample = {
      id: 'dump',
      roads: dump.roads.map(([cls, width, level, path, bridge, mid, p]) => ({ cls, width, level, path: !!path, bridge: !!bridge, mid, line: line(p) })),
      marks: dump.marks.map(([mid, level, bridge, p]) => ({ mid, level, bridge: !!bridge, line: line(p) })),
      arrows: [],
      zebras: dump.zebras.map(([level, bridge, stripes]) => ({ level, bridge: !!bridge, stripes: stripes.map(line) })),
      debug: true,
    };
    const scene = buildScene({ items: [], net, origin: dump.origin, pal: DEFAULT_PALETTE }, () => () => 0, false);
    const span = Number(process.env.STREETS_SPAN ?? 80), k = SIZE / span;
    const px = ([x, y]: XY): XY => [x * k + SIZE / 2, SIZE / 2 - y * k];
    const rgb = new Uint8Array(SIZE * SIZE * 3);
    for (let i = 0; i < SIZE * SIZE; i++) rgb.set([60, 90, 60], i * 3);
    const put = (x: number, y: number, c: number[]) => { if (x >= 0 && y >= 0 && x < SIZE && y < SIZE) rgb.set(c, (y * SIZE + x) * 3); };
    const { pos, col } = scene.streets;
    // lowest first: what lies higher covers it
    const order = Array.from({ length: pos.length / 9 }, (_, t) => t * 9).sort((a, b) => pos[a + 2]! + pos[a + 5]! + pos[a + 8]! - (pos[b + 2]! + pos[b + 5]! + pos[b + 8]!));
    for (const i of order) {
      const [a, b, c] = [0, 3, 6].map((o) => px([pos[i + o]!, pos[i + o + 1]!])) as [XY, XY, XY];
      const colour = [0, 1, 2].map((j) => Math.min(255, Math.round((col[i + j]! / 65535) * 2 * 400)));
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(area) < 1e-6) continue;
      for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))); y <= Math.min(SIZE - 1, Math.ceil(Math.max(a[1], b[1], c[1]))); y++)
        for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))); x <= Math.min(SIZE - 1, Math.ceil(Math.max(a[0], b[0], c[0]))); x++) {
          const u = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / area, v = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / area;
          if (u >= -0.001 && v >= -0.001 && u + v <= 1.001) put(x, y, colour);
        }
    }
    const stroke = (a: XY, b: XY, colour: number[]) => {
      const [p, q] = [px(a), px(b)];
      const n = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1])) || 1;
      for (let i = 0; i <= n; i++) put(Math.round(p[0] + ((q[0] - p[0]) * i) / n), Math.round(p[1] + ((q[1] - p[1]) * i) / n), colour);
    };
    const d = scene.debug!;
    for (const j of d.junctions) j.ring.forEach((a, i) => stroke(a, j.ring[(i + 1) % j.ring.length]!, [255, 200, 0]));
    for (const f of d.forks) for (let k2 = 0; k2 < 24; k2++) {
      const at = (n: number): XY => [f.at[0] + f.half * Math.cos((n * Math.PI) / 12), f.at[1] + f.half * Math.sin((n * Math.PI) / 12)];
      stroke(at(k2), at(k2 + 1), [255, 0, 255]);
    }
    const out = process.env.STREETS_PNG ?? `${process.env.STREETS_DUMP!}.png`;
    writeFileSync(out, png(rgb));
    console.log(`${out}: ${net.roads.length} ways, ${d.junctions.length} junctions, ${d.forks.length} forks, ${d.skipped.length} given up`);
  });
});
