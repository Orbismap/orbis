// The worker that builds the streets, bridges and steps (runner.ts), off the main thread. The first message names the elevation tiles.
import { sceneRunner, type SceneRequest } from './runner';

let run: ReturnType<typeof sceneRunner> | undefined;
self.onmessage = async (e: MessageEvent<{ tiles: string; req: SceneRequest }>) => {
  run ??= sceneRunner(e.data.tiles);
  const reply = await run(e.data.req);
  if (!reply) return;
  const { structures: a, streets: b } = reply.scene;
  (self as unknown as Worker).postMessage(reply, [a.pos.buffer, a.col.buffer, a.nor.buffer, a.gnd.buffer, b.pos.buffer, b.col.buffer, b.nor.buffer, b.gnd.buffer]);
};
