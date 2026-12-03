// Loads and runs the Orbis Pro extension, if the build contains it.
//
// `import.meta.glob` makes the folder optional: without `src/pro` the glob is empty, the build and the app work
// unchanged and `proAvailable` is false (the settings hide the switch). With the folder, three.js and all Pro code
// end up in their own lazy chunk that only loads when Pro is switched on. This file is the ONLY place in the base
// that mentions the folder (a unit test guards that).
import { markerLayerId } from '../map/slots';
import { computed, effect } from '@preact/signals';
import { poiZoomBonus, tierLimitAt } from '../map/poi';
import { mapEngine } from '../state/ui';
import { mapDark, poiLabelsVisible, projection } from '../state/view';
import { reducedMotion } from '../state/settings';
import { shotAt } from '../replay/director';
import { onReplayFrame, replayEffectiveSpeed, replayFocus, setReplayFocus, replayEvent, replayPhase, replayPlaying, replaySeeks, replayT } from '../state/replay';
import { buildingHeightFactor } from '../map/buildings-tilt';
import type { MapEngine } from '../map/types';
import { balloonsChannel, bridgesChannel, deckLines, roadsChannel, buildingsChannel, followCurrent, followWanted, landmarksChannel, powerChannel, shipsChannel, tilesetsChannel, tilesetsState, tracksChannel, treesChannel, windTurbinesChannel } from './channels';
import { proEnabled } from './licence';
import { ROAD_COLOURS } from '../render/roadcolours';
import { MAPTERHORN } from '../map/dem-protocol';
import { demShaping } from '../map/dem-shaping';
import { HILLSHADE_SOURCE, TERRAIN_SOURCE } from '../map/basemaps';
import type { ExtensionHost, OrbisExtension } from './types';

const modules = import.meta.glob<{ default?: OrbisExtension; extension?: OrbisExtension }>('../pro/index.ts');

/** True when this build contains the Pro folder. */
export const proAvailable = Object.keys(modules).length > 0;

export interface ExtensionStatus { id: string; running: boolean }
let status: ExtensionStatus | undefined;
/** For the test hook: what is running. */
export const extensionStatus = () => status;

function makeHost(engine: MapEngine): ExtensionHost {
  return {
    map: engine.ml,
    addCustomLayer: (layer, slot) => engine.addCustomLayer(layer, slot),
    removeLayer: (id) => engine.remove({ layers: [id] }),
    placeLayer: (id, where) => {
      const ml = engine.ml;
      if (!ml.getLayer(id)) return;
      if (where === 'points') return ml.moveLayer(id, markerLayerId('points'));
      // the first layer above the raster marker (the data layers start there), skipping the layer itself
      const layers = ml.getStyle()?.layers ?? [];
      const at = layers.findIndex((l) => l.id === markerLayerId('raster'));
      const next = layers.slice(at + 1).find((l) => l.id !== id);
      if (at >= 0 && next) ml.moveLayer(id, next.id);
    },
    projection,
    mapDark,
    roadColours: ROAD_COLOURS,
    tracks: tracksChannel,
    ships: shipsChannel,
    power: powerChannel,
    trees: treesChannel,
    windTurbines: windTurbinesChannel,
    balloons: balloonsChannel,
    buildings: buildingsChannel,
    bridges: bridgesChannel,
    roads: roadsChannel,
    elevationTiles: MAPTERHORN,
    deckLines: { set: (lines) => { deckLines.value = lines; } },
    // the elevation tiles the map draws, shaped for as long as a claim is held (the solver reads its own, raw ones: `elevationTiles`)
    terrainShaping: { ...demShaping.api, claim: () => { demShaping.attach(engine.ml, [TERRAIN_SOURCE, HILLSHADE_SOURCE]); return demShaping.api.claim(); } },
    landmarks: landmarksChannel,
    tilesets: tilesetsChannel,
    replay: { event: replayEvent, t: replayT, playing: replayPlaying, phase: replayPhase, seeks: replaySeeks, speed: replayEffectiveSpeed, focus: replayFocus, setFocus: setReplayFocus, shot: () => { const ev = replayEvent.peek(); return ev ? shotAt(ev, replayT.peek(), replayFocus.peek()) : null; }, onFrame: onReplayFrame },
    reportTilesets: (state) => { tilesetsState.value = state; },
    holdCamera: () => engine.holdCamera(),
    buildingHeightFactor: () => buildingHeightFactor(engine.ml),
    landmarkLabels: poiLabelsVisible,
    landmarkTierLimit: computed(() => tierLimitAt(poiZoomBonus.value)),
    reducedMotion,
    follow: { wanted: followWanted, report: (ref) => { followCurrent.value = ref; } },
  };
}

/**
 * Starts the extension while `proEnabled` is true and a map exists, disposes it when Pro turns off or the map goes.
 * Call once at app start-up; returns the function that stops everything.
 */
export function startExtensions(): () => void {
  if (!proAvailable) return () => {};
  const load = Object.values(modules)[0]!;
  let stop: (() => void) | undefined;
  let token = 0;
  const dispose = () => {
    token++;
    stop?.();
    followCurrent.value = null;
    tilesetsState.value = { loading: false };
    stop = undefined;
    status = status && { ...status, running: false };
  };
  const stopWatch = effect(() => {
    const on = proEnabled.value;
    const engine = mapEngine.value;
    dispose();
    if (!on || !engine) return;
    const my = token;
    void (async () => {
      await engine.ready;
      if (my !== token) return;
      try {
        const mod = await load();
        const ext = mod.extension ?? mod.default;
        if (!ext || my !== token) return;
        stop = ext.start(makeHost(engine));
        status = { id: ext.id, running: true };
      } catch (e) {
        console.error('[pro] could not start', e);
      }
    })();
  });
  return () => { stopWatch(); dispose(); };
}
