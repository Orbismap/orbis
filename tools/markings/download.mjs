// The painted road markings of Berlin from the street survey ("Straßenbefahrung 2014/15", Geoportal Berlin WFS, dl-de/zero-2.0): marking lines,
// marking areas, arrows/pictograms and the measured carriageway under them. Stand 2014-2016; the district Mitte was not surveyed for markings.
//
//   node tools/markings/download.mjs --out /Users/malte/osm/berlin-survey      one `<layer>.ndjson` per layer; finished files are not fetched again
import { createWriteStream, existsSync, mkdirSync, renameSync } from 'node:fs';
import { once } from 'node:events';
import { join, resolve } from 'node:path';

const WFS = 'https://gdi.berlin.de/services/wfs/strassenbefahrung';
/** WFS layer -> kind and the attribute that holds its code */
export const LAYERS = {
  cm_fahrbahn: { kind: 'road', code: 'material' },
  be_fahrbahnmarkierunglinie: { kind: 'marking_line', code: 'fbl' },
  bp_fahrbahnmarkierung_flaeche: { kind: 'marking_area', code: 'fbf' },
  an_fahrbahnmarkierung_piktogramm: { kind: 'marking_symbol', code: 'pikt_nr' },
};
const PAGE = 5000;
const r7 = (v) => Math.round(v * 1e7) / 1e7;
const round = (c) => (typeof c[0] === 'number' ? [r7(c[0]), r7(c[1])] : c.map(round));

async function getJson(url) {
  for (let a = 0; a < 5; a++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(180000) });
      if (r.ok) return await r.json();
    } catch { /* retry */ }
    await new Promise((s) => setTimeout(s, 2000 * (a + 1)));
  }
  throw new Error(`WFS request failed: ${url}`);
}

async function download(layer, dir) {
  const file = join(dir, `${layer}.ndjson`);
  if (existsSync(file)) return;
  const { kind, code } = LAYERS[layer];
  const out = createWriteStream(`${file}.part`);
  const base = `${WFS}?service=WFS&version=2.0.0&request=GetFeature&typeNames=strassenbefahrung:${layer}&outputFormat=application/json&srsName=EPSG:4326&count=${PAGE}&sortBy=gis_id`;
  for (let start = 0; ; start += PAGE) {
    const d = await getJson(`${base}&startIndex=${start}`);
    for (const f of d.features) {
      if (!f.geometry) continue;
      const line = { type: 'Feature', geometry: { type: f.geometry.type, coordinates: round(f.geometry.coordinates) }, properties: { kind, type: f.properties[code], sec: f.properties.elem_nr } };
      if (!out.write(`${JSON.stringify(line)}\n`)) await once(out, 'drain');
    }
    console.log(`${layer}: ${start + d.features.length}`);
    if (d.features.length < PAGE) break;
  }
  out.end();
  await once(out, 'finish');
  renameSync(`${file}.part`, file);
}

const i = process.argv.indexOf('--out');
const dir = resolve(i > 0 ? process.argv[i + 1] : 'devdata/berlin-survey');
mkdirSync(dir, { recursive: true });
for (const layer of Object.keys(LAYERS)) await download(layer, dir);
