// The worker of the bridge source: decodes the tiles it is given and groups their bridges (bridge-index.ts), off the main thread.
import { BridgeIndex } from './bridge-index';
import type { WorkerRequest, WorkerReply } from './bridge-backend';

const index = new BridgeIndex();
self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const m = e.data;
  if (m.op === 'add') index.add(m.x, m.y, m.bytes);
  else if (m.op === 'hints') index.addHints(m.x, m.y, m.bytes, m.roads);
  else if (m.op === 'useHints') index.useHints(m.on);
  else if (m.op === 'drop') index.drop(m.keys);
  else (self as unknown as Worker).postMessage({ id: m.id, scan: index.scan(m.box) } satisfies WorkerReply);
};
