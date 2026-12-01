/**
 * One build, several apps. The hostname (or `?mode=wetter|bahn|find|map` for local work) decides which one boots:
 *   wetter.maltee.dev → weather dashboard      maps.maltee.dev → Orbis Map      bahn.* → Bus & Bahn      find.* → Orbis Find
 *   navi.maltee.dev → Orbis Navigation (the map build with the navigation HUD, `?mode=navi` locally)
 * Each app is a dynamic import, so the other apps' global CSS and stores are never loaded.
 */
const APPS = ['wetter', 'bahn', 'find'] as const;
/** `navi` is Orbis Navigation: it runs on the map build (own host navi.*, or `?mode=navi`) with the navigation HUD in place of the Karten HUD. */
export type AppMode = (typeof APPS)[number] | 'map' | 'navi';

export function appMode(): AppMode {
  const { hostname, search } = window.location;
  const forced = new URLSearchParams(search).get('mode');
  const known = APPS.find((app) => app === forced);
  if (known || forced === 'map' || forced === 'navi') return known ?? forced as AppMode;
  if (hostname.startsWith('navi.')) return 'navi';
  return APPS.find((app) => hostname.startsWith(`${app}.`)) ?? 'map';
}

/** Same index.html for all apps – each brings its own title, manifest and icons (`public/<app>/`, built by `pnpm brand`). */
function shell(app: Exclude<AppMode, 'map'>, title: string) {
  document.title = title;
  document.documentElement.style.background = '#0a0f18';
  const head = document.head;
  head.querySelector('link[rel="manifest"]')?.setAttribute('href', `./${app}/manifest.webmanifest`);
  head.querySelector('link[rel="icon"]')?.setAttribute('href', `./${app}/favicon.png`);
  head.querySelector('link[rel="icon"]')?.setAttribute('type', 'image/png');
  head.querySelector('link[rel="apple-touch-icon"]')?.setAttribute('href', `./${app}/icons/apple-touch-icon.png`);
  head.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#0a0f18');
}

// Lets each app scope its tokens and global rules; the document is shared once the map takes over.
document.documentElement.dataset.app = appMode();

if (appMode() === 'wetter') {
  shell('wetter', 'Orbis Wetter');
  void import('./wetter/main');
} else if (appMode() === 'bahn') {
  shell('bahn', 'Orbis Bahn');
  void import('./bahn/main');
} else if (appMode() === 'find') {
  shell('find', 'Orbis Find');
  void import('./find/main');
} else {
  // Own host: its own installable app (manifest, icons); `?mode=navi` on the Karten host keeps Karten's.
  if (appMode() === 'navi' && window.location.hostname.startsWith('navi.')) shell('navi', 'Orbis Navigation');
  else if (appMode() === 'navi') document.title = 'Orbis Navigation';
  void import('./main');
}
