// The layer "Innenpläne" at work: follows the view, asks the worker for the venue under it, draws the level picked and offers the others.
import { effect, signal } from '@preact/signals';
import { render } from 'preact';
import type { LayerContext, LayerHandle } from '../../layers/types';
import { indoorWorker } from './client';
import { LevelPicker } from './LevelPicker';
import { MIN_SHOW_ZOOM } from './measures';
import { mountIndoor } from './render';
import type { PlanInfo } from './source';

const NO_VENUE = 'Hier ist kein Innenplan erfasst.';

export async function startIndoor(ctx: LayerContext, url: string): Promise<LayerHandle> {
  const worker = indoorWorker();
  try {
    await Promise.all([worker.open(url), ctx.map.ready]);
  } catch (e) {
    console.warn('[innen]', e);
    worker.dispose();
    ctx.status({ state: 'error', note: 'Innenpläne nicht ladbar' });
    return { destroy() {} };
  }
  if (ctx.signal.aborted) {
    worker.dispose();
    return { destroy() {} };
  }
  const ml = ctx.map.ml;
  const map = mountIndoor(ctx.map, ctx.opacity, (card) => ctx.select(card));
  const plan = signal<PlanInfo | null>(null);
  const level = signal(0);
  /** the level last picked in each venue */
  const picked = new Map<string, number>();
  let dead = false, busy = false, again = false;
  /** the worker's current plan, shown or not */
  let last: PlanInfo | null = null;

  const show = (next: PlanInfo | null) => {
    if (next) {
      const wanted = picked.get(next.venue);
      level.value = wanted !== undefined && next.levels.includes(wanted) ? wanted : next.defaultLevel;
    }
    map.plan(next);
    plan.value = next;
  };

  // one look at a time; a move during it is looked at afterwards
  const look = async () => {
    if (busy) { again = true; return; }
    busy = true;
    try {
      do {
        again = false;
        if (ml.getZoom() < MIN_SHOW_ZOOM) {
          // the worker still has its plan: coming close again must not answer "same"
          if (plan.peek()) show(null);
          continue;
        }
        const { lng, lat } = ml.getCenter();
        ctx.status({ state: plan.peek() ? 'ready' : 'loading' });
        const result = await worker.look([lng, lat]);
        if (dead) return;
        if ('plan' in result) show((last = result.plan));
        // the same venue as before, but it was taken off the map in between
        else if (!plan.peek() && last) show(last);
        ctx.status(plan.peek() ? { state: 'ready' } : { state: 'empty', note: NO_VENUE });
      } while (again && !dead);
    } catch (e) {
      console.warn('[innen]', e);
      if (!dead) ctx.status({ state: 'error', note: 'Innenpläne nicht ladbar' });
    } finally {
      busy = false;
    }
  };

  const host = document.body.appendChild(document.createElement('div'));
  const stopScene = effect(() => {
    const info = plan.value, shown = level.value;
    if (!info) return;
    worker.scene(info.key, shown).then((scene) => {
      if (!dead && scene && plan.peek() === info && level.peek() === shown) map.draw(scene, shown);
    }).catch((e) => console.warn('[innen]', e));
  });
  const stopPicker = effect(() => {
    const info = plan.value;
    render(info && info.levels.length > 1
      ? <LevelPicker levels={info.levels} names={info.names} level={level.value} pick={(l) => { picked.set(info.venue, l); level.value = l; }} />
      : null, host);
  });

  const moved = () => void look();
  ml.on('moveend', moved);
  moved();

  return {
    destroy() {
      dead = true;
      ml.off('moveend', moved);
      stopScene();
      stopPicker();
      render(null, host);
      host.remove();
      map.destroy();
      worker.dispose();
    },
  };
}
