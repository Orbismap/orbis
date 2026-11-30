// "Kompass kalibrieren": the compass belongs to the device, a web page cannot set it. The device does that itself while it is
// moved in a figure eight; this page says how, and shows live where the compass points, so that one can check.
import { useEffect } from 'preact/hooks';
import { Icon } from '@/ui/icons/Icon';
import { directionName, isPoor } from '../data/attitude';
import { compass, compassAccuracy, findNorthAnew, heading, startCompass } from '../state/sensors';
import { calibrating } from '../state/ui';
import { CalibrateFigure } from './CalibrateFigure';

export function Calibrate() {
  // on iOS the app's own north is looked for again, now and after the movement
  useEffect(() => {
    findNorthAnew();
    return findNorthAnew;
  }, []);
  const on = compass.value === 'on' && heading.value !== null;
  const degrees = on ? ((Math.round(heading.value!) % 360) + 360) % 360 : 0;
  const accuracy = compassAccuracy.value;

  return (
    <div class="find-sheet" role="dialog" aria-modal="true" aria-labelledby="find-cal-title" onKeyDown={(e) => { if (e.key === 'Escape') calibrating.value = false; }}>
      <div class="find-sheet-body">
        <header>
          <h1 id="find-cal-title">Kompass kalibrieren</h1>
          <button type="button" class="find-close" aria-label="Schließen" onClick={() => (calibrating.value = false)}><Icon name="close" size={20} /></button>
        </header>
        <p class="find-cal-lead">Bewege dein Handy dreimal in einer großen 8 und drehe es dabei, so:</p>
        <CalibrateFigure />
        <div class="find-compass">
          <svg viewBox="-36 -36 72 72" aria-hidden="true">
            <circle r="34" fill="none" stroke="var(--ink-3)" stroke-width="2" />
            {on && (
              <g transform={`rotate(${-degrees})`}>
                <path d="M0 -28 7 0H-7Z" fill="var(--limb)" />
                <path d="M0 28 7 0H-7Z" fill="var(--text-3)" />
                <text y="-12" text-anchor="middle" font-size="10" font-weight="700" fill="var(--on-limb)">N</text>
              </g>
            )}
          </svg>
          <div>
            {on ? <b>Du schaust nach {directionName(degrees)} ({degrees}°)</b> : <b>Noch kein Signal vom Kompass</b>}
            {on && accuracy !== null && (
              <p class={isPoor(accuracy) ? 'find-text find-warn' : 'find-text'}>{accuracy < 0 ? 'Genauigkeit unbekannt, weiter bewegen.' : `Mögliche Abweichung: bis ${accuracy}°`}</p>
            )}
          </div>
        </div>
        {compass.value === 'ask' && <button type="button" class="find-button find-quiet" onClick={() => void startCompass()}>Kompass einschalten</button>}
        <p class="find-text">Halte das Handy danach flach vor dich und prüfe die Richtung, zum Beispiel entlang einer Straße, deren Verlauf du kennst. Metall und Magnete stören, etwa Auto, Fahrradrahmen oder Magnethülle.</p>
        <p class="find-text">Stimmt die Richtung noch nicht, prüfe in den Einstellungen des Handys, ob die Kompass-Kalibrierung bzw. Standortgenauigkeit eingeschaltet ist, und wiederhole die Bewegung.</p>
        <button type="button" class="find-button" onClick={() => (calibrating.value = false)}>Fertig</button>
      </div>
    </div>
  );
}
