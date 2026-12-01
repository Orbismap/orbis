// Where a place is, as far as its opening hours need to know: the time zone and, in Germany, the state (public holidays differ).
// Only countries that share Europe/Berlin are known; elsewhere the page shows the hours text without saying open or closed.
const CET = new Set(['DE', 'AT', 'CH', 'LI', 'NL', 'BE', 'LU', 'FR', 'IT', 'ES', 'DK', 'SE', 'NO', 'PL', 'CZ', 'SK', 'HU', 'SI', 'HR', 'MC', 'AD', 'SM', 'MT']);
const STATES: Record<string, string> = {
  'baden-wurttemberg': 'BW', bayern: 'BY', berlin: 'BE', brandenburg: 'BB', bremen: 'HB', hamburg: 'HH', hessen: 'HE', 'mecklenburg-vorpommern': 'MV',
  niedersachsen: 'NI', 'nordrhein-westfalen': 'NW', 'rheinland-pfalz': 'RP', saarland: 'SL', sachsen: 'SN', 'sachsen-anhalt': 'ST', 'schleswig-holstein': 'SH', thuringen: 'TH',
};

export interface PlaceRegion { timeZone: string; /** German state code, when the place is in Germany and the state is known */ state?: string; country: string }

const fold = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').trim();

/** null = time zone unknown (do not say open or closed). */
export function regionOf(countryCode: string | undefined, stateName: string | undefined): PlaceRegion | null {
  const country = countryCode?.toUpperCase();
  if (!country || !CET.has(country)) return null;
  const state = country === 'DE' && stateName ? STATES[fold(stateName)] : undefined;
  return { timeZone: 'Europe/Berlin', country, ...(state ? { state } : {}) };
}

/** Holidays are only known for German states; a rule that names PH elsewhere (or without a known state) cannot be judged. */
export const holidaysKnown = (r: PlaceRegion): boolean => r.country === 'DE' && !!r.state;
