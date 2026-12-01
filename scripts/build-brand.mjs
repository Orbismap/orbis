// Regenerates the favicons and app icons in public/. The map shows the Orbis wordmark
// (src/ui/brand/orbis-logo-path.ts), the other apps their Fluent Emoji (sources in scripts/brand/).
// Usage: pnpm brand   (PNGs need playwright-core + system Chrome; SVGs are written regardless)
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ORBIS_LOGO } from '../src/ui/brand/orbis-logo-path.ts';

const pub = (f) => fileURLToPath(new URL(`../public/${f}`, import.meta.url));
const source = (f) => fileURLToPath(new URL(`brand/${f}`, import.meta.url));
const INK = '#f2f6ff', TILE = '#0b1220';
const EMOJI_APPS = ['wetter', 'bahn', 'find', 'navi'];

const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">${body}</svg>\n`;
const tile = (rx) => `<rect width="120" height="120"${rx ? ` rx="${rx}"` : ''} fill="${TILE}"/>`;
/** The wordmark, centred on the 120×120 tile at the given width. */
function logo(width) {
  const scale = width / ORBIS_LOGO.width;
  const x = (120 - width) / 2 - ORBIS_LOGO.x * scale;
  const y = (120 - ORBIS_LOGO.height * scale) / 2 - ORBIS_LOGO.y * scale;
  return `<path transform="translate(${x.toFixed(3)} ${y.toFixed(3)}) scale(${scale.toFixed(6)})" fill="${INK}" d="${ORBIS_LOGO.path}"/>`;
}

const files = {
  'favicon.svg': svg(tile(27) + logo(88)),
  // full-bleed tile, wordmark inside the safe zone (circle of 80 %)
  'icon-maskable.svg': svg(tile(0) + logo(72)),
};
for (const [f, s] of Object.entries(files)) writeFileSync(pub(f), s);
for (const app of EMOJI_APPS) {
  mkdirSync(pub(`${app}/icons`), { recursive: true });
  copyFileSync(source(`${app}.png`), pub(`${app}/favicon.png`));
}
console.log('SVG:', Object.keys(files).join(', '));

const sized = (markup, px) => markup.replace('<svg ', `<svg width="${px}" height="${px}" style="display:block" `);
/** An emoji centred on a square: `share` of the edge, with or without the tile behind it. */
function emoji(app, px, share, background = 'transparent') {
  const data = readFileSync(source(`${app}.png`)).toString('base64');
  return `<div style="width:${px}px;height:${px}px;display:grid;place-items:center;background:${background}"><img src="data:image/png;base64,${data}" style="width:${px * share}px;height:${px * share}px"></div>`;
}

const pngs = [
  ['icon-192.png', 192, sized(files['favicon.svg'], 192)],
  ['icon-512.png', 512, sized(files['favicon.svg'], 512)],
  ['icon-maskable-512.png', 512, sized(files['icon-maskable.svg'], 512)],
  ['apple-touch-icon.png', 180, sized(svg(tile(0) + logo(84)), 180)], // iOS rounds the corners itself, so full-bleed
  ...EMOJI_APPS.flatMap((app) => [
    [`${app}/icons/icon-192.png`, 192, emoji(app, 192, 1)],
    [`${app}/icons/icon-512.png`, 512, emoji(app, 512, 1)],
    [`${app}/icons/icon-maskable-512.png`, 512, emoji(app, 512, 0.7, TILE)],
    [`${app}/icons/apple-touch-icon.png`, 180, emoji(app, 180, 0.8, TILE)],
  ]),
];
try {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  for (const [out, px, markup] of pngs) {
    const page = await browser.newPage({ viewport: { width: px, height: px } });
    await page.setContent(`<body style="margin:0;background:transparent">${markup}</body>`);
    await page.screenshot({ path: pub(out), omitBackground: true });
    await page.close();
  }
  await browser.close();
  console.log('PNG:', pngs.map((p) => p[0]).join(', '));
} catch (e) {
  console.warn('PNGs skipped:', e.message);
}
