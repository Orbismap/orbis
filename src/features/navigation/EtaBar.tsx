import { useState } from 'preact/hooks';
import { formatTime, NNBSP } from '../../core/format';
import { distanceText, durationParts } from './guide';
import { cycleVoice, endNavigation, navBlitzer, navFollow, navProgress, navSimFactor, navSimulating, navTheme, navVoice, type NavTheme } from '../../state/navigation';
import { VOICE_MODES } from './voice';
import { Icon } from '../../ui/icons/Icon';
import { navRoute } from '../../state/navigation';
import { ManeuverIcon } from './icons';
import { wakeState } from './wakelock';

const THEMES: { id: NavTheme; label: string }[] = [
  { id: 'auto', label: 'Automatisch' },
  { id: 'day', label: 'Tag' },
  { id: 'night', label: 'Nacht' },
];

/** The bottom bar: minutes left (big), distance and arrival, "Beenden". Pulled up by its handle it holds the options. */
export function EtaBar() {
  const p = navProgress.value;
  const r = navRoute.value;
  const [open, setOpen] = useState(false);
  if (!p || !r) return null;
  const parts = durationParts(p.remainingTime);
  const arrival = formatTime(Date.now() + p.remainingTime * 1000);
  return (
    <section class="nv-eta" data-open={open} aria-label="Fahrtinformationen">
      <button type="button" class="nv-eta-handle" aria-expanded={open} aria-controls="nv-eta-more" aria-label={open ? 'Optionen einklappen' : 'Optionen und Wegbeschreibung'} onClick={() => setOpen(!open)} />
      <div class="nv-eta-row">
        <div class="nv-eta-main">
          <div class="nv-eta-time num" aria-label="Verbleibende Fahrzeit">
            {parts.map((x) => (
              <span key={x.unit}>
                <b>{x.value}</b>
                <small>{x.unit}</small>
              </span>
            ))}
          </div>
          <div class="nv-eta-sub num">{distanceText(p.remaining)} · {arrival}{NNBSP}Uhr</div>
          {(wakeState.value === 'denied' || wakeState.value === 'unsupported') && <div class="nv-eta-hint">Bildschirm kann sich sperren</div>}
        </div>
        <button type="button" class="nv-exit" onClick={endNavigation}>Beenden</button>
      </div>
      {open && (
        <div class="nv-eta-more" id="nv-eta-more">
          <h3>Sprachsteuerung</h3>
          <div class="nv-seg" role="radiogroup" aria-label="Sprachsteuerung">
            {VOICE_MODES.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={navVoice.value === m.id} onClick={() => (navVoice.value = m.id)}>{m.label}</button>
            ))}
          </div>
          <h3>Kartenansicht</h3>
          <div class="nv-seg" role="radiogroup" aria-label="Kartenansicht">
            {THEMES.map((t) => (
              <button key={t.id} type="button" role="radio" aria-checked={navTheme.value === t.id} onClick={() => (navTheme.value = t.id)}>{t.label}</button>
            ))}
          </div>
          {navSimulating.value && (
            <>
              <h3>Simulation</h3>
              <div class="nv-seg" role="radiogroup" aria-label="Simulationstempo">
                {[1, 2, 4].map((f) => (
                  <button key={f} type="button" role="radio" aria-checked={navSimFactor.value === f} onClick={() => (navSimFactor.value = f)}>{f}×</button>
                ))}
              </div>
            </>
          )}
          <h3>Wegbeschreibung</h3>
          <ol class="nv-steps">
            {r.steps.slice(p.next).map((s, i) => (
              <li key={s.start} data-now={i === 0}>
                <ManeuverIcon arrow={s.arrow} size={24} />
                <span>
                  {s.title}
                  {s.road && <small>{s.road}</small>}
                </span>
                <em class="num">{distanceText(Math.max(0, s.start - (r.cum[r.cum.length - 1]! - p.remaining)))}</em>
              </li>
            ))}
          </ol>
          <h3>Blitzerwarnung</h3>
          <button type="button" class="nv-switch" role="switch" aria-checked={navBlitzer.value} onClick={() => (navBlitzer.value = !navBlitzer.value)}>
            <span>Blitzer und mobile Kontrollen melden</span>
            <i aria-hidden="true" />
          </button>
        </div>
      )}
    </section>
  );
}

/** Own speed, and the limit of the road when OpenStreetMap knows it (red when above it). */
export function SpeedBlock({ speed, limit }: { speed: number; limit: number | undefined }) {
  const kmh = Math.round(speed * 3.6);
  const over = limit !== undefined && kmh > limit + 2;
  return (
    <div class="nv-speed" data-over={over} aria-label={`Tempo ${kmh} Kilometer pro Stunde${limit ? `, erlaubt ${limit}` : ''}`}>
      {limit !== undefined && <div class="nv-limit" aria-hidden="true"><b class="num">{limit}</b></div>}
      <div class="nv-own" aria-hidden="true">
        <b class="num">{kmh}</b>
        <small>km/h</small>
      </div>
    </div>
  );
}

/** Round buttons on the right: back to the vehicle (compass), whole route, voice. */
export function Controls({ bearing, onOverview, onAddStop }: { bearing: number; onOverview: () => void; onAddStop: () => void }) {
  const voice = navVoice.value;
  const label = VOICE_MODES.find((m) => m.id === voice)!.label;
  const following = navFollow.value;
  return (
    <div class="nv-controls">
      <button type="button" class="nv-round" data-lost={!following} aria-label={following ? 'Karte nach Norden ausrichten' : 'Zurück zum Fahrzeug'} title={following ? 'Kompass' : 'Zurück zum Fahrzeug'} onClick={() => (navFollow.value = true)}>
        {following ? (
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" style={{ transform: `rotate(${-bearing}deg)` }}>
            <path d="M12 3 16 12H8z" fill="#e5322d" />
            <path d="M12 21 8 12h8z" fill="currentColor" opacity=".55" />
          </svg>
        ) : (
          <Icon name="navigate" size={22} />
        )}
      </button>
      <button type="button" class="nv-round" aria-label="Zwischenstopp hinzufügen" title="Suche entlang der Route" onClick={onAddStop}>
        <Icon name="search" size={22} />
      </button>
      <button type="button" class="nv-round" data-state={voice} aria-label={`Sprachsteuerung: ${label}. Wechseln`} title={label} onClick={cycleVoice}>
        <Icon name={voice === 'off' ? 'volume-off' : 'volume'} size={22} />
        {voice === 'alerts' && <i class="nv-round-badge" aria-hidden="true">!</i>}
      </button>
      <button type="button" class="nv-round" aria-label="Ganze Route zeigen" title="Routenübersicht" onClick={onOverview}>
        <Icon name="route" size={22} />
      </button>
    </div>
  );
}
