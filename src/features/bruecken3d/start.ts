// Publishes the bridges and tunnels of the view while the layer `bruecken` runs it. The tiles are fetched here; decoding them, grouping their bridges
// and selecting the groups of the view is done by the bridge index in a worker (`bridge-backend.ts`), so a scan costs the main thread next to nothing.
import type { Map as MlMap } from 'maplibre-gl';
import { bridgeGroupFootprints, bridgesChannel, tunnelFootprints } from '../../ext/channels';
import { boxInside, reachBox, type Box } from '../../map/view-reach';
import { createBridgeBackend } from './bridge-backend';
import { hash64, hintKey } from './groups';
import { ROADS_SET } from '../strassen/roadhints';
import { archiveReader, hintReader } from './hints';
import { TileFeed, tileKey, tilesCovering } from './tiles';

const SOURCE = 'ofm';
/** bridges and tunnels are modelled from here on (the street-scale rendering starts about here too) */
export const BRIDGE_MIN_ZOOM = 14.5;
const SCAN_DELAY_MS = 250;
const MARGIN = 0.25;
/** how often the tiles are read again for groups that are not whole (a bridge of 7 km crosses four tiles) */
const COMPLETE_ROUNDS = 5;
/** most tiles read for groups, besides those of the view */
const MAX_EXTRA_TILES = 14;
/** a view tile that failed is asked for again after this long (ms) */
const RETRY_MS = 16_000;

/** Publishes the bridges and tunnels of the view on the channel while it runs (the layer `bruecken` starts it); returns the function that stops it. */
export function startBridgeSource(ml: MlMap): () => void {
  const backend = createBridgeBackend();
  const feed = new TileFeed(backend, hintReader(), () => { if (!dead) schedule(); }, archiveReader(ROADS_SET));
  let dead = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false, again = false;
  let published = false;
  let lastSig = '';
  let covered: Box | undefined;
  const clear = () => {
    if (published) { published = false; lastSig = ''; covered = undefined; bridgesChannel.reset(); bridgeGroupFootprints.value = null; tunnelFootprints.value = null; }
  };
  const scan = async () => {
    timer = undefined;
    if (dead) return;
    if (running) { again = true; return; }
    running = true;
    try {
      if (ml.getZoom() < BRIDGE_MIN_ZOOM || !ml.getSource(SOURCE)) { clear(); return; }
      const view = reachBox(ml);
      const padW = (view[2] - view[0]) * MARGIN, padH = (view[3] - view[1]) * MARGIN;
      const box: Box = [view[0] - padW, view[1] - padH, view[2] + padW, view[3] + padH];
      const wanted = new Map(tilesCovering(box).map((t) => [tileKey(t[0], t[1]), t] as const));
      // the tiles of the view first: nothing is published until they are there
      await Promise.all([...wanted.values()].map(([x, y]) => feed.load(x, y)));
      if (dead) return;
      // a tile that could not be had is tried again after a while
      if ([...wanted.values()].some(([x, y]) => !feed.has(x, y))) { setTimeout(() => { if (!dead) schedule(); }, RETRY_MS); return; }
      let r = await backend.scan(box);
      // the tiles that groups of the view stand on beyond it: loaded, and asked again until every group is whole (or the tiles are not to be had)
      let extra = 0;
      for (let round = 0; round < COMPLETE_ROUNDS && !dead; round++) {
        const fresh = r.more.filter(([x, y]) => !wanted.has(tileKey(x, y)) && extra < MAX_EXTRA_TILES);
        if (!fresh.length) break;
        for (const t of fresh) { wanted.set(tileKey(t[0], t[1]), t); extra++; }
        await Promise.all(fresh.map(([x, y]) => feed.load(x, y)));
        r = await backend.scan(box);
      }
      if (dead) return;
      const { shown } = r;
      const sig = `${shown.length}:${r.tunnelsWhole ? 1 : 0}:${hash64(shown.map((b) => `${b.id}|${b.grounded}|${b.joins.flat().length}|${b.needs.map((n) => `${Math.round(n.from)}-${Math.round(n.to)}-${Math.round(n.clr)}`).join(',')}|${b.approach.map((a) => a?.length ?? 0)}|${b.area?.length ?? 0}|${b.widthM}${hintKey(b.hints)}`).join('\n'))}`;
      covered = box;
      if (published && sig === lastSig) return;
      lastSig = sig;
      published = true;
      // the footprints by group: the flat bridges of a group step aside once the extension has its deck lines on the map (`bridgesCovered`), never before
      bridgeGroupFootprints.value = { byGroup: new Map(Object.entries(r.byGroup)), whole: r.more.length === 0 };
      tunnelFootprints.value = { byId: new Map(Object.entries(r.tunnels)), whole: r.tunnelsWhole };
      bridgesChannel.publish(() => shown);
    } finally {
      running = false;
      if (again && !dead) { again = false; schedule(); }
    }
  };
  const schedule = () => { if (timer === undefined) timer = setTimeout(() => void scan(), SCAN_DELAY_MS); };
  const onMoveEnd = () => { if (!covered || !boxInside(covered, reachBox(ml))) schedule(); };
  ml.on('moveend', onMoveEnd);
  schedule();
  return () => {
    dead = true;
    feed.dispose();
    clearTimeout(timer);
    ml.off('moveend', onMoveEnd);
    backend.dispose();
    bridgesChannel.reset();
    bridgeGroupFootprints.value = null;
    tunnelFootprints.value = null;
  };
}
