import { useEffect, useState } from 'preact/hooks';
import { findOrt, type Ort } from '../../data/orte';
import { Icon } from '../../ui/icons/Icon';
import { cx } from '../../ui/hooks';
import { momentAt, openState, parseHours, stateText, type OpenState } from './hours';
import { holidaysKnown, regionOf } from './region';
import { useReverse } from './reverse';

const cache = new Map<string, Ort | null>();

/** The OpenStreetMap record of a place (hours, contact, address) or null when there is none. `undefined` while it loads. */
export function useOrt(title: string, lng: number, lat: number): Ort | null | undefined {
  const key = `${title}|${lng.toFixed(5)},${lat.toFixed(5)}`;
  const [ort, setOrt] = useState<Ort | null | undefined>(cache.get(key));
  useEffect(() => {
    if (cache.has(key)) return setOrt(cache.get(key));
    setOrt(undefined);
    const ctl = new AbortController();
    void findOrt(title, lng, lat, ctl.signal).then((o) => {
      if (ctl.signal.aborted) return;
      cache.set(key, o);
      setOrt(o);
    });
    return () => ctl.abort();
  }, [key]);
  return ort;
}

const CUISINE: Record<string, string> = {
  italian: 'Italienisch', pizza: 'Pizza', german: 'Deutsch', regional: 'Regional', greek: 'Griechisch', turkish: 'Türkisch', kebab: 'Döner', burger: 'Burger', chinese: 'Chinesisch',
  vietnamese: 'Vietnamesisch', indian: 'Indisch', japanese: 'Japanisch', sushi: 'Sushi', thai: 'Thailändisch', asian: 'Asiatisch', korean: 'Koreanisch', coffee_shop: 'Café',
  french: 'Französisch', spanish: 'Spanisch', american: 'Amerikanisch', arab: 'Arabisch', lebanese: 'Libanesisch', mediterranean: 'Mediterran', international: 'International',
  ice_cream: 'Eis', sandwich: 'Sandwiches', vegan: 'Vegan', vegetarian: 'Vegetarisch', seafood: 'Fisch', steak_house: 'Steak', fish: 'Fisch', cake: 'Kuchen', bakery: 'Bäckerei', mexican: 'Mexikanisch',
};
const cuisineText = (k: string) => k.split(';').map((c) => c.trim()).filter(Boolean).map((c) => CUISINE[c] ?? c.charAt(0).toUpperCase() + c.slice(1).replace(/_/g, ' ')).join(', ');
const WHEELCHAIR = { yes: 'Rollstuhlgerecht', limited: 'Eingeschränkt rollstuhlgerecht', no: 'Nicht rollstuhlgerecht' } as const;
const tel = (p: string) => `tel:${p.replace(/[^\d+]/g, '')}`;
const host = (u: string) => u.replace(/^https?:\/\/(www\.)?/, '').replace(/\/.*$/, '');
const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : /^[\w.-]+\.[a-z]{2,}/i.test(u) ? `https://${u}` : null);

/** Opening state for the headline: unknown whenever the rule, the time zone or the holidays cannot be judged. */
function useOpenState(ort: Ort, lng: number, lat: number): OpenState {
  const rev = useReverse(lng, lat);
  const hours = ort.hours ? parseHours(ort.hours) : null;
  const region = rev ? regionOf(rev.countryCode, rev.state) : null;
  const needsHolidays = !!ort.hours && /\bPH\b/.test(ort.hours);
  if (!hours || !region || (needsHolidays && !holidaysKnown(region))) return { state: 'unknown' };
  return openState(hours, momentAt(new Date(), region.timeZone, region.state ?? ''));
}

/** Hours, contact, address and accessibility of a place, from the OpenStreetMap tiles. Nothing is shown when the place has no record. */
export function OrtInfo({ title, lng, lat }: { title: string; lng: number; lat: number }) {
  const ort = useOrt(title, lng, lat);
  if (!ort) return null;
  return <OrtBody ort={ort} lng={lng} lat={lat} />;
}

function OrtBody({ ort, lng, lat }: { ort: Ort; lng: number; lat: number }) {
  const st = useOpenState(ort, lng, lat);
  const url = ort.website ? safeUrl(ort.website) : null;
  const nothing = !ort.hours && !ort.phone && !url && !ort.address && !ort.wheelchair && !ort.cuisine;
  if (nothing) return null;
  return (
    <section class="place-ort" aria-label="Angaben zum Ort">
      {ort.hours && (
        <div class="place-hours">
          <p class={cx('place-open', st.state === 'open' && (st.soon ? 'is-soon' : 'is-open'), st.state === 'closed' && 'is-closed')}>{stateText(st)}</p>
          {/* the original text stays visible: it is what OpenStreetMap says, and the only answer when the rule is not understood */}
          <p class="place-hours-raw">{ort.hours}</p>
        </div>
      )}
      <ul class="place-contact">
        {ort.phone && (
          <li>
            <Icon name="phone" size={18} />
            <a href={tel(ort.phone)}>{ort.phone}</a>
          </li>
        )}
        {url && (
          <li>
            <Icon name="globe" size={18} />
            <a href={url} target="_blank" rel="noopener noreferrer">{host(url)}</a>
          </li>
        )}
        {ort.address && (
          <li>
            <Icon name="pin" size={18} />
            <span>{ort.address}</span>
          </li>
        )}
      </ul>
      {(ort.wheelchair || ort.cuisine) && (
        <p class="place-tags">
          {ort.cuisine && <span>{cuisineText(ort.cuisine)}</span>}
          {ort.wheelchair && <span>{WHEELCHAIR[ort.wheelchair]}</span>}
        </p>
      )}
      <p class="place-src">
        Quelle: <a href={`https://www.openstreetmap.org/${{ n: 'node', w: 'way', r: 'relation' }[ort.id[0] as 'n' | 'w' | 'r']}/${ort.id.slice(1)}`} target="_blank" rel="noopener noreferrer">OpenStreetMap</a>
        {' · '}
        <a href={`https://www.openstreetmap.org/edit?${{ n: 'node', w: 'way', r: 'relation' }[ort.id[0] as 'n' | 'w' | 'r']}=${ort.id.slice(1)}`} target="_blank" rel="noopener noreferrer">Fehler melden</a>
      </p>
    </section>
  );
}
