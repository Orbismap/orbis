// A link into the walk mode (#/walk/…, core/url.ts): starts the walk at its spot as soon as the map is there.
import { effect } from '@preact/signals';
import { parseHash } from '../../core/url';
import { mapEngine } from '../../state/ui';
import { walkActive, walkWanted } from '../../state/walk';
import { startWalk, stopWalk } from './controller';

/** How long the tiles at the spot are waited for (ms): the ground's height should be known before the player is put there. */
const PATIENCE_MS = 8000;

/** Call before `startUrlSync`: a map link that arrives while walking has to end the walk before its view is applied. */
export function startWalkFromUrl(): void {
  window.addEventListener('hashchange', () => {
    const link = window.location.hash;
    const u = parseHash(link);
    if (!walkActive.peek() || !(u.view || u.walk)) return;
    stopWalk();
    // leaving writes the map's own view into the URL at once: put the link back for url-sync to read
    window.history.replaceState(window.history.state, '', link);
  });
  effect(() => {
    const spot = walkWanted.value;
    const ml = mapEngine.value?.ml;
    if (!spot || !ml) return;
    const since = Date.now();
    const timer = setInterval(() => {
      if (!(ml.isStyleLoaded() && ml.areTilesLoaded()) && Date.now() - since < PATIENCE_MS) return;
      clearInterval(timer);
      startWalk(spot);
      walkWanted.value = null;
    }, 100);
    return () => clearInterval(timer);
  });
}
