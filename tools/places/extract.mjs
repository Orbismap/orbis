#!/usr/bin/env node
// Orte (POIs) aus einem OSM-Auszug als kompakte GeoJSONL-Punkte, Grundlage für Ortsseiten und „Suche in der Nähe“.
// Prototyp zum Messen (docs/PLAN-ALLTAG.md, „Erster Schritt“): läuft lokal, lädt nichts hoch.
//   node tools/places/extract.mjs <region.osm.pbf> <out.geojsonl> [--stats]
// Schritte: osmium tags-filter (nwr, mit referenzierten Knoten) → osmium export (Punkte, Wege, Flächen) → Mittelpunkt für
// Flächen → Kategorie und kurze Felder. Doppelte (gleicher Ort als Punkt und als Gebäude) werden zusammengelegt.
import { spawn, execFileSync } from 'node:child_process';
import { createReadStream, createWriteStream, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { CATEGORIES, categorize, record } from './places.mjs';

const [pbf, out] = process.argv.slice(2);
if (!pbf || !out) {
  console.error('usage: extract.mjs <region.osm.pbf> <out.geojsonl>');
  process.exit(2);
}
const tmp = mkdtempSync(join(tmpdir(), 'orte-'));
const filtered = join(tmp, 'poi.pbf');
const keys = [...new Set(CATEGORIES.flatMap((c) => c.match.map((m) => m.split('=')[0])))];
execFileSync('osmium', ['tags-filter', '-O', '-o', filtered, pbf, ...keys.map((k) => `nwr/${k}`)], { stdio: 'inherit' });

const ex = spawn('osmium', ['export', '-f', 'geojsonseq', '--geometry-types=point,polygon', '--add-unique-id=type_id', filtered], { stdio: ['ignore', 'pipe', 'inherit'] });
const rl = createInterface({ input: ex.stdout });
const o = createWriteStream(out);
const seen = new Map(); // grobe Zelle + Name + Kategorie → schon vorhanden
let total = 0, kept = 0, dup = 0, unnamed = 0;
const byCat = {};

/** osmium numbers areas as a<id>: even = way (id/2), odd = relation ((id-1)/2). */
function osmId(id) {
  const m = /^a(\d+)$/.exec(id);
  if (!m) return id;
  const n = Number(m[1]);
  return n % 2 === 0 ? `w${n / 2}` : `r${(n - 1) / 2}`;
}

function centroid(g) {
  if (g.type === 'Point') return g.coordinates;
  const ring = g.type === 'Polygon' ? g.coordinates[0] : g.coordinates[0][0];
  let a = 0, x = 0, y = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x0, y0] = ring[i], [x1, y1] = ring[i + 1];
    const f = x0 * y1 - x1 * y0;
    a += f; x += (x0 + x1) * f; y += (y0 + y1) * f;
  }
  if (Math.abs(a) < 1e-18) return ring[0];
  return [x / (3 * a), y / (3 * a)];
}

for await (const line of rl) {
  const s = line.replace(/^\x1e/, '');
  if (!s) continue;
  total++;
  const f = JSON.parse(s);
  const tags = f.properties ?? {};
  const cat = categorize(tags);
  if (!cat) continue;
  const [lng, lat] = centroid(f.geometry);
  const r = record(tags, cat, lng, lat, osmId(String(f.id ?? '')));
  if (!r) { unnamed++; continue; }
  const key = `${Math.round(lng * 4000)},${Math.round(lat * 8000)}|${r.n ?? ''}|${cat.id}`; // ≈ 28 m
  if (r.n && seen.has(key)) { dup++; continue; }
  if (r.n) seen.set(key, 1);
  kept++;
  byCat[cat.id] = (byCat[cat.id] ?? 0) + 1;
  o.write(JSON.stringify({ type: 'Feature', geometry: { type: 'Point', coordinates: [+lng.toFixed(6), +lat.toFixed(6)] }, properties: r }) + '\n');
}
o.end();
rmSync(tmp, { recursive: true, force: true });
console.error(JSON.stringify({ gelesen: total, behalten: kept, doppelt: dup, ohneName: unnamed, nachKategorie: byCat }, null, 1));
