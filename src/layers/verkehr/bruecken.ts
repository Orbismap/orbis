// "Brücken & Tunnel": bridges as 3D decks over the terrain (surface and centre line on the deck, piers down to the ground) and the portals
// of tunnels where they come up out of it. A layer of Orbis Pro's 3D stage, so it has no map layer of its own: it starts the source that
// publishes the bridges and tunnels of the view (`features/bruecken3d/source.ts`) and needs the terrain, which it switches on while it is on
// (like the layer "Gelände"; the terrain stays on as long as one of the two holds it).
import { effect } from '@preact/signals';
import { DEM_SOURCE } from '../../render/gl/latest';
import { startBridgeSource, BRIDGE_MIN_ZOOM } from '../../features/bruecken3d/source';
import { proEnabled } from '../../ext/licence';
import { proAvailable } from '../../ext/loader';
import { claimTerrain } from '../../state/view';
import { defineLayer } from '../define';

export default defineLayer({
  id: 'bruecken',
  category: 'verkehr',
  title: 'Brücken & Tunnel',
  summary: 'Brücken in 3D mit Fahrbahn, Mittellinie und Pfeilern über dem Gelände, Tunnelportale dort, wo der Tunnel aus dem Berg kommt; ab Zoomstufe 14,5 (Orbis Pro)',
  icon: 'car',
  color: '#8D95A6',
  form: 'lines',
  cadence: 'static',
  minZoom: BRIDGE_MIN_ZOOM,
  coverage: 'Welt',
  sources: [
    { name: 'OpenFreeMap / OpenStreetMap-Mitwirkende', url: 'https://openfreemap.org/', license: 'ODbL 1.0' },
    DEM_SOURCE,
  ],
  legend: {
    type: 'classes',
    items: [
      { color: '#3a3f4d', label: 'Brücke: Fahrbahn mit Mittellinie', shape: 'line' },
      { color: '#9097a3', label: 'Pfeiler und Brüstung', shape: 'square' },
      { color: '#15151a', label: 'Tunnelportal', shape: 'square' },
    ],
  },
  keywords: ['brücke', 'bruecke', 'brücken', 'tunnel', 'viadukt', 'talbrücke', 'portal', 'unterführung', 'bridge', 'bridges', 'tunnels', 'viaduct', 'brunnel'],

  mount(ctx) {
    // the heights of the terrain are what the decks stand on and the piers reach down to
    const releaseTerrain = claimTerrain();
    let stopSource: (() => void) | undefined;
    const stop = effect(() => {
      stopSource?.();
      stopSource = undefined;
      if (!proAvailable || !proEnabled.value) {
        ctx.status({ state: 'empty', note: 'Brücken und Tunnel in 3D brauchen Orbis Pro' });
        return;
      }
      stopSource = startBridgeSource(ctx.map.ml);
      ctx.status({ state: 'ready', note: 'Brücken und Tunnelportale aus den Kartenkacheln, ab Zoomstufe 14,5' });
    });
    return {
      destroy() {
        stop();
        stopSource?.();
        releaseTerrain();
      },
    };
  },
});
