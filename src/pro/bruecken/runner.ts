// Runs builds of the streets (scene.ts) on their own ground: waits for the elevation tiles a build stands on, then builds. Used by the worker
// (`scene.worker.ts`) and, where there are no workers, on the main thread. Only the newest request is built: one that finds a newer one
// arrived while its tiles loaded gives up.
import { StableGround, webReader, type TileReader } from './ground';
import { buildScene, localFrame, M_PER_DEG, sceneTiles, type GroundAt, type Scene, type SceneInput } from './scene';

export interface SceneRequest { gen: number; input: SceneInput }
/** the scene, `retry`: a tile could not be read (offline, server error), ask again later; null: a newer request came */
export type SceneReply = { gen: number; scene: Scene; retry: boolean };

export function sceneRunner(source: string | TileReader): (req: SceneRequest) => Promise<SceneReply | null> {
  const ground = new StableGround(typeof source === 'string' ? webReader(source) : source);
  let newest = 0;
  return async ({ gen, input }) => {
    newest = Math.max(newest, gen);
    const need = sceneTiles(input);
    const missing = need.filter(([x, y]) => !ground.has(x, y));
    let retry = false;
    if (missing.length) {
      try { await ground.load(missing); } catch { retry = true; }
    }
    if (gen !== newest) return null;
    // a place whose tile could not be read takes the height last read (a build never stands anything on sea level by mistake): such a build is not kept
    const groundAt: GroundAt = (origin) => {
      const read = ground.localReader(origin[0], origin[1], localFrame(origin).kx, M_PER_DEG);
      let last = 0;
      return (x, y) => { const h = read(x, y); if (h !== undefined) last = h; return last; };
    };
    const scene = buildScene(input, groundAt, !retry);
    ground.trim(need);
    return { gen, scene, retry };
  };
}
