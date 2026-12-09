// The street photo: a window over the map (on the phone a full page), MapillaryJS inside. Walking on from a panorama
// stays on panoramas as long as there are any. MapillaryJS itself shows the author, the date and its attribution.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Viewer as MapillaryViewer, ViewerBearingEvent, ViewerImageEvent, ViewerNavigationEdgeEvent } from 'mapillary-js';
import { panoDeadEnd } from '../../data/mapillary';
import { hudMapLeft } from '../../state/hud';
import { naviActive } from '../../state/navigation';
import { closeStreetView, streetView, type StreetViewRequest } from '../../state/streetview';
import { isMobile, mapEngine } from '../../state/ui';
import { IconButton } from '../../ui/Button';
import { photoMarker } from './marker';
import './streetview.css';

const NOTHING = { cached: false, edges: [] as unknown[] };

export function StreetView() {
  const request = streetView.value;
  // no street photos while guiding (see layers/medien/strassenbilder)
  if (!request || naviActive.value) return null;
  return <Window request={request} />;
}

function Window({ request }: { request: StreetViewRequest }) {
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<{ v: MapillaryViewer; keepToPanos(on: boolean): void } | null>(null);
  const wanted = useRef(request);
  wanted.current = request;
  const [photo, setPhoto] = useState<{ id: string; pano: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  // desktop starts as a window beside the map, the phone as a full page
  const [big, setBig] = useState(isMobile.peek());

  useEffect(() => {
    const engine = mapEngine.peek();
    const el = host.current;
    if (!el || !engine) return;
    let dead = false;
    let resize: ResizeObserver | undefined;
    const marker = photoMarker(engine);
    setFailed(false);
    setReady(false);

    void import('./viewer-lib').then(({ Viewer }) => {
      if (dead) return;
      const v = new Viewer({ accessToken: wanted.current.token, container: el, component: { cover: false } });
      let panosOnly = false;
      let sequence = NOTHING;
      let spatial = NOTHING;
      const keepToPanos = (on: boolean) => {
        if (on === panosOnly) return;
        panosOnly = on;
        void v.setFilter(on ? ['==', 'cameraType', 'spherical'] : undefined).catch(() => {});
      };
      viewer.current = { v, keepToPanos };
      const edges = () => {
        if (wanted.current.mode !== 'nur360' && panosOnly && panoDeadEnd(sequence, spatial)) keepToPanos(false);
      };
      v.on('image', (e: ViewerImageEvent) => {
        const { id, cameraType, lngLat } = e.image;
        const pano = cameraType === 'spherical';
        sequence = spatial = NOTHING;
        setPhoto({ id, pano });
        marker.move([lngLat.lng, lngLat.lat]);
        keepToPanos(pano);
      });
      v.on('bearing', (e: ViewerBearingEvent) => marker.turn(e.bearing));
      v.on('sequenceedges', (e: ViewerNavigationEdgeEvent) => { sequence = e.status; edges(); });
      v.on('spatialedges', (e: ViewerNavigationEdgeEvent) => { spatial = e.status; edges(); });
      resize = new ResizeObserver(() => v.resize());
      resize.observe(el);
      setReady(true);
    }).catch(() => !dead && setFailed(true));

    return () => {
      dead = true;
      resize?.disconnect();
      viewer.current?.v.remove();
      viewer.current = null;
      marker.remove();
    };
  }, [request.token]);

  useEffect(() => {
    const current = viewer.current;
    if (!ready || !current) return;
    setFailed(false);
    // the filter of the last walk must not keep the asked photo out
    current.keepToPanos(false);
    void current.v.moveTo(request.imageId).catch((e: Error) => e.name !== 'CancelMapillaryError' && setFailed(true));
  }, [ready, request]);

  return (
    <section class="cap sv" data-big={big || undefined} style={{ '--sv-left': `${hudMapLeft.value}px` }} aria-label="Straßenbild">
      <header class="sv-head">
        <span class="sv-badge" data-pano={photo?.pano || undefined}>{photo ? (photo.pano ? '360°' : '2D') : '…'}</span>
        <a class="sv-source" href={photo ? `https://www.mapillary.com/app/?pKey=${photo.id}&focus=photo` : 'https://www.mapillary.com/'} target="_blank" rel="noopener noreferrer">Mapillary</a>
        <IconButton icon="map" label={big ? 'Karte zeigen' : 'Bild vergrößern'} pressed={!big} onClick={() => setBig(!big)} />
        <IconButton icon="close" label="Schließen" shortcut="Esc" onClick={closeStreetView} />
      </header>
      <div class="sv-body">
        <div class="sv-canvas" ref={host} />
        {failed && <p class="sv-error" role="alert">Das Bild konnte nicht geladen werden.</p>}
      </div>
    </section>
  );
}
