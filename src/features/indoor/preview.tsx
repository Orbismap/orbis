// Developer preview of the indoor plans (docs/INNENPLAN-PLAN.md): only in the dev server and only with `?innen` (see boot.tsx).
// Draws the test export of Berlin Hauptbahnhof, flies there and offers the levels.
import { effect, signal } from '@preact/signals';
import { render } from 'preact';
import type { FeatureCollection } from 'geojson';
import { mapEngine } from '../../state/ui';
import { buildIndoor, sceneAt, storeyOf, type IndoorModel } from './build';
import { LevelPicker } from './LevelPicker';
import { mountIndoor } from './render';

const CAMERA = { zoom: 18, pitch: 60, bearing: 28 };

/** merges the other levels' floors and walls while the page is idle, so that switching is immediate */
function prewarm(model: IndoorModel) {
  const rest = model.levels.filter((l) => !model.storeys.has(l));
  const idle = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 60));
  const next = () => {
    const level = rest.shift();
    if (level === undefined) return;
    storeyOf(model, level);
    idle(next);
  };
  idle(next);
}

export function startIndoorPreview(): void {
  let started = false;
  const stop = effect(() => {
    const engine = mapEngine.value;
    if (!engine || started) return;
    started = true;
    void (async () => {
      const [{ default: text }] = await Promise.all([import('./fixtures/berlin-hbf.json?raw'), engine.ready]);
      const data = JSON.parse(text) as FeatureCollection;
      const t0 = performance.now();
      const model = buildIndoor(data);
      const t1 = performance.now();
      sceneAt(model, model.defaultLevel);
      console.info(`[innen] build ${(t1 - t0).toFixed(0)} ms, level ${model.defaultLevel} ${(performance.now() - t1).toFixed(0)} ms`, model.stats);
      const plan = mountIndoor(engine, model);
      const level = signal(model.defaultLevel);
      const host = document.body.appendChild(document.createElement('div'));
      effect(() => {
        plan.show(level.value);
        render(<LevelPicker levels={model.levels} names={model.names} level={level.value} pick={(l) => (level.value = l)} />, host);
      });
      engine.flyTo({ center: model.center, ...CAMERA });
      prewarm(model);
    })().catch((e) => console.error('[innen]', e));
    queueMicrotask(() => stop());
  });
}
