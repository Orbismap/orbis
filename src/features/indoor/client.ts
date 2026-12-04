// The map's end of the indoor worker.
import type { LngLat } from '../../core/geo';
import type { IndoorScene } from './build';
import type { IndoorReply, IndoorRequest } from './protocol';
import type { Look } from './source';

type Ask = IndoorRequest extends infer R ? (R extends IndoorRequest ? Omit<R, 'id'> : never) : never;

export function indoorWorker() {
  const worker = new Worker(new URL('./indoor.worker.ts', import.meta.url), { type: 'module' });
  const waiting = new Map<number, { resolve(v: never): void; reject(e: Error): void }>();
  let next = 1;
  worker.onmessage = (e: MessageEvent<IndoorReply>) => {
    const r = e.data, w = waiting.get(r.id);
    waiting.delete(r.id);
    if (r.ok) w?.resolve(r.result as never);
    else w?.reject(new Error(r.error));
  };
  const ask = <T>(message: Ask) => new Promise<T>((resolve, reject) => {
    const id = next++;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ ...message, id });
  });
  return {
    open: (url: string) => ask<null>({ op: 'open', url }),
    look: (at: LngLat) => ask<Look>({ op: 'look', at }),
    scene: (key: string, level: number) => ask<IndoorScene | null>({ op: 'scene', key, level }),
    dispose() {
      worker.terminate();
      waiting.clear();
    },
  };
}
