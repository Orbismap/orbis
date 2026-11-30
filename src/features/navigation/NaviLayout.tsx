import { useEffect, useState } from 'preact/hooks';
import { OrbisSwitcher } from '../../ui/hud/OrbisHud';
import { mapEngine } from '../../state/ui';
import { addViaStop, navFollow, navLimit, navNight, navPhase, navPos, navRoute } from '../../state/navigation';
import { Banner } from './Banner';
import { Controls, EtaBar, SpeedBlock } from './EtaBar';
import { Arrived, PlaceField, Preview, Where } from './Planner';
import './navigation.css';

/** The HUD of Orbis Navigation, in place of the Karten HUD: Mini-Hub on top left (CLAUDE.md), the rest by phase. */
export function NaviLayout() {
  const phase = navPhase.value;
  const [bearing, setBearing] = useState(0);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    const ml = mapEngine.value?.ml;
    if (!ml) return;
    const on = () => setBearing(ml.getBearing());
    on();
    ml.on('rotate', on);
    return () => void ml.off('rotate', on);
  }, [mapEngine.value]);
  const pos = navPos.value;
  const overview = () => {
    const r = navRoute.peek();
    const ml = mapEngine.peek()?.ml;
    if (!r || !ml) return;
    navFollow.value = false;
    let w = 180, s = 90, e = -180, n = -90;
    for (const [x, y] of r.coords) (w = Math.min(w, x), e = Math.max(e, x), s = Math.min(s, y), n = Math.max(n, y));
    const col = window.matchMedia('(min-width: 900px), (orientation: landscape) and (max-height: 520px)').matches;
    ml.fitBounds([w, s, e, n], { padding: col ? { top: 80, bottom: 80, right: 80, left: 460 } : { top: 170, bottom: 220, left: 40, right: 70 }, pitch: 0, bearing: 0, duration: 900 });
  };
  return (
    <div class="nv" data-phase={phase} data-night={navNight.value} data-follow={navFollow.value}>
      <OrbisSwitcher project="navi" />
      {phase === 'search' && <Where />}
      {phase === 'preview' && <Preview />}
      {phase === 'arrived' && <Arrived />}
      {phase === 'driving' && (
        <>
          <Banner />
          <Controls bearing={bearing} onOverview={overview} onAddStop={() => setAdding(true)} />
          <div class="nv-bottom">
            {pos && <SpeedBlock speed={pos.speed} limit={navLimit.value} />}
            <EtaBar />
          </div>
          {adding && (
            <section class="nv-card nv-add" aria-label="Zwischenstopp">
              <header>
                <h2>Zwischenstopp</h2>
                <button type="button" class="nv-x" aria-label="Schließen" onClick={() => setAdding(false)}>×</button>
              </header>
              <PlaceField label="Zwischenstopp" placeholder="Ort suchen" autoFocus onPick={(s) => (setAdding(false), addViaStop(s))} />
            </section>
          )}
        </>
      )}
    </div>
  );
}
