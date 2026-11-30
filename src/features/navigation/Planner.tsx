import { useState } from 'preact/hooks';
import { usePlaces } from '../search/Search';
import { MODES, formatDistance, formatDuration, type RouteMode } from '../routes/osrm';
import { beginDrive, endNavigation, navChoice, navDest, navOrigin, navRoutes, navTravel, planTrip, setDestination, setOrigin } from '../../state/navigation';
import { coordStop, savedPlaces, type Stop } from '../../state/routes';
import { isMobile, mapEngine } from '../../state/ui';
import { Icon } from '../../ui/icons/Icon';
import type { NavRoute } from './route';

const MODE_ICON = { car: 'car', bike: 'bike', foot: 'walk' } as const;

/** A search field with the saved places and the found places below it: a pick runs `onPick` with the stop. */
export function PlaceField({ placeholder, onPick, withMe, autoFocus, label }: { placeholder: string; onPick: (s: Stop) => void; withMe?: boolean; autoFocus?: boolean; label: string }) {
  const [text, setText] = useState('');
  const found = usePlaces(text);
  const q = text.trim().toLowerCase();
  const saved = savedPlaces.value.filter((p) => !q || p.title.toLowerCase().includes(q)).slice(0, 5);
  const options: { key: string; icon: 'bookmark' | 'pin' | 'locate'; title: string; sub?: string; run: () => Promise<Stop> | Stop }[] = [
    ...(withMe && !q ? [{ key: 'me', icon: 'locate' as const, title: 'Mein Standort', run: async () => { const p = await mapEngine.peek()!.locate(); return { id: 'me', title: 'Mein Standort', lng: p.lng, lat: p.lat }; } }] : []),
    ...saved.map((p) => ({ key: `s${p.id}`, icon: 'bookmark' as const, title: p.title, sub: p.subtitle, run: () => p })),
    ...found.places.filter((p) => !saved.some((x) => x.title === p.title)).map((p) => ({ key: p.id, icon: 'pin' as const, title: p.title, sub: p.subtitle, run: () => ({ ...coordStop(p.lng, p.lat), title: p.title, subtitle: p.subtitle }) })),
  ];
  const [hi, setHi] = useState(0);
  const pick = async (o: (typeof options)[number] | undefined) => {
    if (!o) return;
    try {
      onPick(await o.run());
    } catch {
      /* the field stays; the stop could not be made (no position) */
    }
  };
  return (
    <div class="nv-field">
      <label class="nv-input">
        <Icon name="search" size={18} />
        <input
          type="search"
          aria-label={label}
          placeholder={placeholder}
          autocomplete="off"
          spellcheck={false}
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autofocus={autoFocus}
          value={text}
          onInput={(e) => (setText((e.currentTarget as HTMLInputElement).value), setHi(0))}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') (e.preventDefault(), setHi((hi + 1) % Math.max(1, options.length)));
            else if (e.key === 'ArrowUp') (e.preventDefault(), setHi((hi - 1 + options.length) % Math.max(1, options.length)));
            else if (e.key === 'Enter') (e.preventDefault(), void pick(options[hi]));
          }}
        />
      </label>
      {options.length > 0 && (
        <ul class="nv-sugg" role="listbox" aria-label="Vorschläge">
          {options.map((o, k) => (
            <li key={o.key}>
              <button type="button" role="option" aria-selected={k === hi} onMouseMove={() => k !== hi && setHi(k)} onClick={() => void pick(o)}>
                <Icon name={o.icon} size={18} />
                <span>
                  <b>{o.title}</b>
                  {o.sub && <small>{o.sub}</small>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {found.status === 'loading' && options.length === 0 && <p class="nv-note">Suche läuft</p>}
      {found.status === 'ok' && options.length === 0 && <p class="nv-note">Nichts gefunden</p>}
    </div>
  );
}

function Modes() {
  return (
    <div class="nv-seg" role="radiogroup" aria-label="Fortbewegung">
      {MODES.map((m) => (
        <button key={m.id} type="button" role="radio" aria-checked={navTravel.value === m.id} onClick={() => (navTravel.value = m.id as RouteMode, void planTrip())}>
          <Icon name={MODE_ICON[m.id]} size={16} /> {m.label}
        </button>
      ))}
    </div>
  );
}

/** "Wohin?": the first screen of the Navigation app. */
export function Where() {
  return (
    <section class="nv-card nv-where" aria-label="Ziel wählen">
      <h2>Wohin?</h2>
      <PlaceField label="Ziel" placeholder="Ziel suchen" onPick={setDestination} autoFocus={!isMobile.value} />
      <Modes />
    </section>
  );
}

/** What an alternative trades: said in a few words, as Google's route options do. */
export function tradeoff(r: NavRoute, fastest: NavRoute): string {
  const dt = Math.round((r.duration - fastest.duration) / 60);
  const parts: string[] = [];
  if (dt >= 1) parts.push(`+${dt}${' '}Min.`);
  if (r.distance < fastest.distance * 0.95) parts.push('kürzere Strecke');
  return parts.join(' · ');
}

/** The route and its alternatives, with "Start" and, for trying it out, "Simulieren". */
export function Preview() {
  const st = navRoutes.value;
  const dest = navDest.value;
  const origin = navOrigin.value;
  const [editing, setEditing] = useState(false);
  const routes = st.status === 'ok' ? st.routes : [];
  const c = Math.min(navChoice.value, Math.max(0, routes.length - 1));
  const fastest = routes[0];
  return (
    <section class="nv-card nv-preview" aria-label="Route">
      <header>
        <div>
          <h2>{dest?.title ?? 'Ziel'}</h2>
          {dest?.subtitle && <p>{dest.subtitle}</p>}
        </div>
        <button type="button" class="nv-x" aria-label="Schließen" onClick={endNavigation}>
          <Icon name="close" size={18} />
        </button>
      </header>
      <div class="nv-from">
        <span>Von</span>
        {editing || (st.status === 'error' && !origin) ? (
          <PlaceField label="Start" placeholder="Start suchen" withMe autoFocus onPick={(s) => (setEditing(false), setOrigin(s.id === 'me' ? null : s))} />
        ) : (
          <button type="button" onClick={() => setEditing(true)}>
            {origin?.title ?? 'Mein Standort'} <Icon name="chevron-down" size={14} />
          </button>
        )}
      </div>
      <Modes />
      {st.status === 'loading' && <p class="nv-note" role="status">Route wird berechnet</p>}
      {st.status === 'error' && <p class="nv-note nv-err" role="alert">{st.message}</p>}
      {routes.length > 0 && fastest && (
        <div class="nv-opts" role="radiogroup" aria-label="Routenoptionen">
          {routes.map((r, k) => (
            <button key={k} type="button" role="radio" aria-checked={k === c} class="nv-opt" onClick={() => (navChoice.value = k)}>
              <span class="nv-opt-n">{k === 0 ? 'Schnellste' : `Alternative ${k}`}</span>
              <b class="num">{formatDuration(r.duration)}</b>
              <small class="num">{formatDistance(r.distance)}{r.via ? ` · über ${r.via}` : ''}</small>
              {k > 0 && tradeoff(r, fastest) && <em>{tradeoff(r, fastest)}</em>}
            </button>
          ))}
        </div>
      )}
      <div class="nv-actions">
        <button type="button" class="nv-go" disabled={routes.length === 0} onClick={() => beginDrive(false)}>
          <Icon name="navigate" size={18} /> Start
        </button>
        <button type="button" class="nv-sim" disabled={routes.length === 0} onClick={() => beginDrive(true)}>
          Fahrt simulieren
        </button>
      </div>
    </section>
  );
}

export function Arrived() {
  const dest = navDest.value;
  return (
    <section class="nv-card nv-arrived" aria-label="Ziel erreicht" role="status">
      <Icon name="pin" size={28} />
      <h2>Ziel erreicht</h2>
      {dest && <p>{dest.title}</p>}
      <button type="button" class="nv-go" onClick={endNavigation}>Fertig</button>
    </section>
  );
}
