// Builds `markings.pmtiles` from the survey layers of download.mjs. Needs `tippecanoe`.
//
//   node tools/markings/build.mjs --in /Users/malte/osm/berlin-survey --out devdata/markings/berlin.pmtiles
//
// The tiles hold what the road network of the app is made of (`render/roadsurvey.ts` puts them into it), not how it is drawn. One zoom (14), 4 cm fine:
// `area` (measured carriageway, where it has markings), `mark` (painted lines; `k`: the pattern, `MARK_PATTERN` in `render/roadmarks.ts`), `arrow` (points: `k`
// the directions, `rot` degrees clockwise from north), `stripe` (zebra bars and hatching, the bars of one crossing in one feature).
// One process, files are streamed line by line.
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createReadStream, createWriteStream, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { ARROWS, arrowCode, bearing, heading, stopDirection, stripes, toLL, toM, unit } from './geom.mjs';

/** line codes (FBL, "Attributbeschreibung der Straßenbefahrung 2014") -> pattern; 10 checked against the map: it is what marks parking bays */
export const LINE_KIND = { 1: 'a', 2: 's', 3: 't', 4: 'y', 5: 'x', 6: 'g', 7: 'g', 8: 'e', 9: 'u', 10: 'p', 11: 'p' };
const AREA_KIND = { 1: 'boundary', 2: 'prohibited', 3: 'zebra' };

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return resolve(i > 0 ? process.argv[i + 1] : fallback); };
const src = arg('--in', 'devdata/berlin-survey');
const target = arg('--out', 'devdata/markings/berlin.pmtiles');
mkdirSync(dirname(target), { recursive: true });
const seq = `${target}.geojsonl`;
const out = createWriteStream(seq);
const counts = {};

async function put(layer, geometry, properties = {}) {
  counts[layer] = (counts[layer] ?? 0) + 1;
  if (!out.write(`${JSON.stringify({ type: 'Feature', tippecanoe: { layer }, geometry, properties })}\n`)) await once(out, 'drain');
}
async function* read(layer) {
  for await (const l of createInterface({ input: createReadStream(join(src, `${layer}.ndjson`)) })) if (l) yield JSON.parse(l);
}
const linesOf = (g) => (g.type === 'MultiLineString' ? g.coordinates : [g.coordinates]);
const ringsOf = (g) => (g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates]).map((p) => p[0]);

// a grid over line segments, to find the lane line and the stop lines around an arrow
const CELL = 25;
const grid = () => new Map();
function index(g, a, b) {
  const seg = [a, b];
  for (let i = Math.floor(Math.min(a[0], b[0]) / CELL); i <= Math.floor(Math.max(a[0], b[0]) / CELL); i++)
    for (let j = Math.floor(Math.min(a[1], b[1]) / CELL); j <= Math.floor(Math.max(a[1], b[1]) / CELL); j++) {
      const k = `${i},${j}`;
      if (g.has(k)) g.get(k).push(seg); else g.set(k, [seg]);
    }
}
function around(g, [x, y], r) {
  const found = new Set();
  for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++)
    for (let j = Math.floor((y - r) / CELL); j <= Math.floor((y + r) / CELL); j++) for (const s of g.get(`${i},${j}`) ?? []) found.add(s);
  return [...found];
}
function distance(p, [a, b]) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

const lanes = grid(), stops = grid(), crossings = grid();
// the carriageway goes in only where markings were surveyed (not in Mitte): it covers the estimated streets of the map, markings and all
const marked = new Set();
const spot = ([lon, lat], i = 0, j = 0) => `${Math.floor(toM([lon, lat])[0] / 100) + i},${Math.floor(toM([lon, lat])[1] / 100) + j}`;
for await (const f of read('be_fahrbahnmarkierunglinie')) for (const line of linesOf(f.geometry)) for (const p of line) marked.add(spot(p));
for await (const f of read('cm_fahrbahn')) if (ringsOf(f.geometry).some((r) => r.some((p) => marked.has(spot(p))))) await put('area', f.geometry);
for await (const f of read('be_fahrbahnmarkierunglinie')) {
  const code = Number.parseInt(f.properties.type, 10);
  const kind = LINE_KIND[code];
  if (!kind) continue;
  await put('mark', f.geometry, { k: kind });
  const g = code === 3 ? stops : code === 5 ? crossings : code === 1 || code === 2 || code === 9 ? lanes : undefined;
  if (!g) continue;
  for (const line of linesOf(f.geometry)) for (let i = 1; i < line.length; i++) index(g, toM(line[i - 1]), toM(line[i]));
}
const paint = (rings) => ({ type: 'MultiPolygon', coordinates: rings.map((r) => [r.map(toLL)]) });
for await (const f of read('bp_fahrbahnmarkierung_flaeche')) {
  const kind = AREA_KIND[Number.parseInt(f.properties.type, 10)];
  if (!kind) continue;
  if (kind !== 'zebra') for (const r of ringsOf(f.geometry)) await put('mark', { type: 'LineString', coordinates: r }, { k: 'e' });
  if (kind === 'boundary') continue;
  const style = kind === 'zebra' ? {} : { width: 0.3, gap: 1.2, turnBy: Math.PI / 4 };
  const bars = ringsOf(f.geometry).flatMap((r) => stripes(r.map(toM), style));
  if (bars.length) await put('stripe', paint(bars));
}

for (const s of new Set([...stops.values()].flat())) s[2] = stopDirection(s, around(crossings, s[0], 20));

// arrows: first those whose stop line says the direction, then the others from an arrow beside or behind them in the same lane
const arrows = [];
for await (const f of read('an_fahrbahnmarkierung_piktogramm')) {
  const code = arrowCode(f.properties.type);
  if (!code) continue;
  const at = toM(f.geometry.coordinates);
  let near, d = 6;
  for (const s of around(lanes, at, 6)) { const x = distance(at, s); if (x < d && Math.hypot(s[1][0] - s[0][0], s[1][1] - s[0][1]) > 1) { d = x; near = s; } }
  const axis = near && unit([near[1][0] - near[0][0], near[1][1] - near[0][1]]);
  arrows.push({ code, at, axis, dir: axis && heading(at, axis, around(stops, at, 120)) });
}
const known = arrows.filter((a) => a.dir);
let dropped = 0;
for (const a of arrows) {
  if (!a.dir && a.axis) {
    const mate = known.find((b) => Math.abs(b.at[0] - a.at[0]) < 40 && Math.abs(b.at[1] - a.at[1]) < 40
      && Math.abs((b.at[0] - a.at[0]) * a.axis[1] - (b.at[1] - a.at[1]) * a.axis[0]) < 2.5 && Math.abs(a.axis[0] * b.dir[0] + a.axis[1] * b.dir[1]) > 0.9);
    if (mate) a.dir = a.axis[0] * mate.dir[0] + a.axis[1] * mate.dir[1] > 0 ? a.axis : [-a.axis[0], -a.axis[1]];
  }
  if (!a.dir) { dropped++; continue; }
  await put('arrow', { type: 'Point', coordinates: toLL(a.at) }, { k: ARROWS[a.code], rot: bearing(a.dir) });
}
out.end();
await once(out, 'finish');
console.log('features', counts, `arrows: ${arrows.length - dropped} placed, ${dropped} without a direction`);

// no buffer: what crosses a tile edge is cut there and lies in each tile once; nothing is simplified or dropped
const run = spawnSync('tippecanoe', ['-o', target, '--force', '-q', '-Z14', '-z14', '--full-detail=15', '--buffer=0', '-r1', '--no-line-simplification', '--no-feature-limit', '--no-tile-size-limit', '--no-tiny-polygon-reduction', seq], { stdio: 'inherit' });
rmSync(seq);
if (run.status !== 0) process.exit(run.status ?? 1);
console.log(`${target}: ${(statSync(target).size / 1e6).toFixed(1)} MB`);
