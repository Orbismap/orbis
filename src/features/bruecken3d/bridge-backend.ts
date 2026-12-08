// Where the bridge index runs: in a worker (`bridges.worker.ts`: tile decoding and grouping take 100 ms or more, too long for the main thread), or
// inline where there are no workers (tests, old engines). The same `BridgeIndex` either way, so what comes out is the same.
import type { Box } from '../../map/view-reach';
import { BridgeIndex } from './bridge-index';
import type { BridgeScan } from './source';
import type { TileSink } from './tiles';

export type WorkerRequest = { op: 'add'; x: number; y: number; bytes: Uint8Array | null } | { op: 'hints'; x: number; y: number; bytes: Uint8Array | null; roads?: Uint8Array | null } | { op: 'useHints'; on: boolean } | { op: 'drop'; keys: string[] } | { op: 'scan'; id: number; box: Box };
export type WorkerReply = { id: number; scan: BridgeScan };

export interface BridgeBackend extends TileSink {
  /** the scan of the tiles given so far, for a box */
  scan(box: Box): Promise<BridgeScan>;
  dispose(): void;
}

export function createBridgeBackend(): BridgeBackend {
  try {
    if (typeof Worker === 'undefined') throw new Error('no workers');
    const worker = new Worker(new URL('./bridges.worker.ts', import.meta.url), { type: 'module' });
    const waiting = new Map<number, (r: BridgeScan) => void>();
    let next = 1;
    worker.onmessage = (e: MessageEvent<WorkerReply>) => { waiting.get(e.data.id)?.(e.data.scan); waiting.delete(e.data.id); };
    const send = (m: WorkerRequest, transfer: Transferable[] = []) => worker.postMessage(m, transfer);
    return {
      // the bytes go over without a copy: the tile is the worker's from here on
      add: (x, y, bytes) => send({ op: 'add', x, y, bytes }, bytes ? [bytes.buffer] : []),
      addHints: (x, y, bytes, roads) => send({ op: 'hints', x, y, bytes, roads }, [bytes, roads].flatMap((b) => (b ? [b.buffer] : []))),
      useHints: (on) => send({ op: 'useHints', on }),
      drop: (keys) => send({ op: 'drop', keys }),
      scan: (box) => new Promise((resolve) => { const id = next++; waiting.set(id, resolve); send({ op: 'scan', id, box }); }),
      dispose: () => { worker.terminate(); waiting.clear(); },
    };
  } catch {
    const index = new BridgeIndex();
    return { add: (x, y, bytes) => index.add(x, y, bytes), addHints: (x, y, bytes, roads) => index.addHints(x, y, bytes, roads), useHints: (on) => index.useHints(on), drop: (keys) => index.drop(keys), scan: (box) => Promise.resolve(index.scan(box)), dispose: () => {} };
  }
}
