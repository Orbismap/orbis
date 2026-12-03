// When are the lines of the decks on the screen? The flat bridges may step aside only then: no frame without a bridge, none with two.
import type { Map as MlMap } from 'maplibre-gl';

/** gives up waiting for the sources after this long (ms) and goes on: a bridge that never shows would be worse than one that shows twice for a moment */
export const DRAWN_TIMEOUT_MS = 4000;

type Timer = ReturnType<typeof setTimeout>;
export interface DrawnHooks { raf: (fn: () => void) => void; later: (fn: () => void, ms: number) => Timer; clear: (t: Timer) => void }
const BROWSER: DrawnHooks = { raf: (fn) => requestAnimationFrame(fn), later: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t) };

/**
 * Calls `done` once the GeoJSON sources have taken their new data (their tiles are cut in a worker) and two frames have been drawn with it. Returns the
 * function that cancels (a newer set of lines came).
 */
export function afterDrawn(ml: Pick<MlMap, 'isSourceLoaded' | 'on' | 'off' | 'triggerRepaint'>, sourceIds: readonly string[], done: () => void, hooks: DrawnHooks = BROWSER): () => void {
  let over = false, cancelled = false;
  let timer: Timer | undefined;
  const finish = () => {
    if (over) return;
    over = true;
    ml.off('sourcedata', check);
    if (timer !== undefined) hooks.clear(timer);
    ml.triggerRepaint();
    // the frame that draws the lines, then one more: the flat bridges step aside after the lines are on screen
    hooks.raf(() => { if (!cancelled) hooks.raf(() => { if (!cancelled) done(); }); });
  };
  const check = () => { if (!over && sourceIds.every((id) => ml.isSourceLoaded(id))) finish(); };
  ml.on('sourcedata', check);
  timer = hooks.later(finish, DRAWN_TIMEOUT_MS);
  check();
  return () => { over = true; cancelled = true; ml.off('sourcedata', check); if (timer !== undefined) hooks.clear(timer); };
}
