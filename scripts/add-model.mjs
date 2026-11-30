#!/usr/bin/env node
// Scaffolds a new aircraft (or other) 3D model into a staging directory:
//   - copies the .glb
//   - updates <staging>/<group>/registry.json, for aircraft registry-v2.json (models + types)
//   - appends to <staging>/<group>/CREDITS.json, for aircraft CREDITS-v2.json
// Usage:
//   node scripts/add-model.mjs --glb ./a350.glb --id a350 --length 73.8 \
//     --type A359:66.8 --type A35K:73.8 \
//     --title "Airbus A350-1000" --author "OUTPISTON" \
//     --license "CC BY-NC-SA 4.0" --source "https://sketchfab.com/outpiston" \
//     [--group aircraft] [--staging ./models-staging]
//
// Upload the files afterwards one by one, the registry last (the command is printed at the end). Not with the data repo's
// collectors/upload.sh: it would put them in the wrong folder and may replace the bucket's manifest.json.
// Published files stay in caches: a changed model needs a new file name.

import { readFileSync, writeFileSync, copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const args = process.argv.slice(2);
const get = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const getAll = (k) => { const out = []; for (let i = 0; i < args.length; i++) if (args[i] === k) out.push(args[i + 1]); return out; };

const staging = resolve(get('--staging') || './models-staging');
const group = get('--group') || 'aircraft';
const modelsDir = get('--models-dir') || 'models';
const glbPath = get('--glb');
const originalPath = get('--original');
const id = get('--id') || (glbPath ? basename(glbPath, '.glb') : undefined);
const name = get('--name') || (glbPath ? basename(glbPath) : undefined);
const length = parseFloat(get('--length'));
const types = getAll('--type');
const title = get('--title') || id;
const author = get('--author') || 'unknown';
const license = get('--license') || 'unknown';
const source = get('--source') || '';
const dir = join(staging, modelsDir, group);

if (!glbPath || !id || !Number.isFinite(length)) {
  console.error('required: --glb <path> --id <model-id> --length <metres>');
  process.exit(1);
}

mkdirSync(dir, { recursive: true });
const targetFile = name || basename(glbPath);
copyFileSync(glbPath, join(dir, targetFile));
if (originalPath) {
  mkdirSync(join(staging, 'import'), { recursive: true });
  copyFileSync(originalPath, join(staging, 'import', basename(originalPath)));
}

// older versions of the app read the files without -v2 (see src/pro/planes/aircraft-models.ts)
const version = group === 'aircraft' ? '-v2' : '';
const regPath = join(dir, `registry${version}.json`);
const reg = existsSync(regPath) ? JSON.parse(readFileSync(regPath, 'utf8')) : { models: {}, types: {} };
reg.models = reg.models || {};
reg.types = reg.types || {};
reg.models[id] = { file: targetFile, length };
for (const t of types) {
  const [code, len] = t.split(':');
  if (!code) continue;
  reg.types[code.trim().toUpperCase()] = [id, len ? parseFloat(len) : length];
}
writeFileSync(regPath, JSON.stringify(reg, null, 2) + '\n');

const creditsPath = join(dir, `CREDITS${version}.json`);
const credits = existsSync(creditsPath) ? JSON.parse(readFileSync(creditsPath, 'utf8')) : [];
if (!credits.some((c) => c.file === targetFile)) {
  credits.push({ file: targetFile, title, author, license, source });
}
writeFileSync(creditsPath, JSON.stringify(credits, null, 2) + '\n');

console.log(`added model "${id}" (${targetFile}) to ${dir}`);
console.log(`  models: ${Object.keys(reg.models).length}, types: ${Object.keys(reg.types).length}`);
console.log('upload, the registry last:');
for (const f of [targetFile, basename(creditsPath), basename(regPath)]) {
  const type = f.endsWith('.json') ? 'application/json' : 'model/gltf-binary';
  console.log(`  wrangler r2 object put "orbis-assets/${modelsDir}/${group}/${f}" --remote --file "${join(dir, f)}" --content-type ${type}`);
}
