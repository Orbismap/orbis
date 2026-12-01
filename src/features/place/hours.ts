// OSM `opening_hours` for the place page: "Jetzt geöffnet bis 19 Uhr". Reads the common subset (weekdays, PH, off, 24/7, times
// that run past midnight) and says "unknown" for everything else (months, weeks, sunrise, "nach Vereinbarung" ...): the
// page then shows the original text instead of guessing. Time of day is worked out in the time zone of the place.

export type Day = 0 | 1 | 2 | 3 | 4 | 5 | 6; // Mo = 0
interface Rule { days: Set<Day>; ph: boolean; off: boolean; spans: [number, number][] } // minutes of the day, end may pass 1440
export interface Hours { rules: Rule[]; always: boolean; text: string }

const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const TIME = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/;

function parseDays(s: string): { days: Set<Day>; ph: boolean } | null {
  const days = new Set<Day>();
  let ph = false;
  for (const part of s.split(',')) {
    const p = part.trim();
    if (p === 'PH') ph = true;
    else {
      const m = /^([A-Z][a-z])(?:-([A-Z][a-z]))?$/.exec(p);
      if (!m) return null;
      const a = DAYS.indexOf(m[1]!);
      const b = m[2] ? DAYS.indexOf(m[2]) : a;
      if (a < 0 || b < 0) return null;
      for (let d = a; ; d = (d + 1) % 7) {
        days.add(d as Day);
        if (d === b) break;
      }
    }
  }
  return days.size || ph ? { days, ph } : null;
}

function parseSpans(s: string): [number, number][] | null {
  const out: [number, number][] = [];
  for (const part of s.split(',')) {
    const m = TIME.exec(part.trim());
    if (!m) return null;
    const a = +m[1]! * 60 + +m[2]!;
    let b = +m[3]! * 60 + +m[4]!;
    if (+m[1]! > 24 || +m[3]! > 24 || +m[2]! > 59 || +m[4]! > 59 || a >= 1440) return null;
    if (b <= a) b += 1440; // runs past midnight (b == a: whole day)
    out.push([a, b]);
  }
  return out.length ? out : null;
}

/** null = not understood (show the original text). */
export function parseHours(text: string): Hours | null {
  const t = text.trim();
  if (t === '24/7') return { rules: [], always: true, text: t };
  if (!t) return null; // anything beyond the grammar below (months, weeks, sunrise, comments, "+") fails a chunk and gives null
  const rules: Rule[] = [];
  // rules are separated by ";" — and by "," when a weekday follows ("Mo-Fr 09-18, Sa 10-14")
  const chunks = t.split(';').flatMap((c) => c.split(/(?<=\d),(?=\s*(?:Mo|Tu|We|Th|Fr|Sa|Su|PH)\b)/));
  for (let chunk of chunks) {
    chunk = chunk.trim();
    if (!chunk) continue;
    const m = /^(?:([A-Za-z][A-Za-z,\- ]*?)\s+)?(off|closed|\d{1,2}:\d{2}-\d{1,2}:\d{2}(?:\s*,\s*\d{1,2}:\d{2}-\d{1,2}:\d{2})*)$/.exec(chunk);
    if (!m) return null;
    const sel = m[1] ? parseDays(m[1].replace(/\s+/g, '')) : { days: new Set<Day>([0, 1, 2, 3, 4, 5, 6]), ph: false };
    if (!sel) return null;
    if (m[2] === 'off' || m[2] === 'closed') rules.push({ ...sel, off: true, spans: [] });
    else {
      const spans = parseSpans(m[2]!);
      if (!spans) return null;
      rules.push({ ...sel, off: false, spans });
    }
  }
  return rules.length ? { rules, always: false, text: t } : null;
}

/** Spans of one day in minutes (may pass 1440 into the next day). Later rules replace earlier ones for the days they name. */
function spansOf(h: Hours, day: Day, holiday: boolean): [number, number][] {
  if (h.always) return [[0, 1440]];
  let spans: [number, number][] = [];
  for (const r of h.rules) {
    if (r.days.has(day) || (holiday && r.ph)) spans = r.off ? [] : r.spans;
  }
  return spans;
}

/** A moment at the place: weekday, minutes since midnight, and whether the day is a public holiday (asked per day offset). */
export interface Moment { day: Day; minute: number; holiday: (offset: number) => boolean }
export type OpenState =
  | { state: 'open'; until?: At; soon: boolean }
  | { state: 'closed'; next?: At }
  | { state: 'unknown' };
/** `offset` days after today, `minute` of that day (0–1439). */
export interface At { offset: number; minute: number; day: Day }

const dayAt = (d: Day, offset: number): Day => ((((d + offset) % 7) + 7) % 7) as Day;

export function openState(h: Hours | null, now: Moment): OpenState {
  if (!h) return { state: 'unknown' };
  if (h.always) return { state: 'open', soon: false };
  // every span that touches today, as absolute minutes from today 00:00 (yesterday's spill-over starts negative)
  const all: [number, number][] = [];
  for (let off = -1; off <= 8; off++) {
    for (const [a, b] of spansOf(h, dayAt(now.day, off), now.holiday(off))) all.push([off * 1440 + a, off * 1440 + b]);
  }
  all.sort((x, y) => x[0] - y[0]);
  const t = now.minute;
  let end: number | undefined;
  for (const [a, b] of all) {
    if (a <= t && t < b) {
      end = b;
      for (const [a2, b2] of all) if (a2 <= end && b2 > end) end = b2; // contiguous spans (e.g. 00:00 follows 24:00) run together
      break;
    }
  }
  if (end !== undefined) {
    if (end - t > 8 * 1440) return { state: 'open', soon: false };
    const off = Math.floor(end / 1440);
    return { state: 'open', until: { offset: off, minute: end - off * 1440, day: dayAt(now.day, off) }, soon: end - t <= 60 };
  }
  const next = all.find(([a]) => a > t);
  if (!next) return { state: 'closed' };
  const off = Math.floor(next[0] / 1440);
  return { state: 'closed', next: { offset: off, minute: next[0] - off * 1440, day: dayAt(now.day, off) } };
}

const NAMES = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
/** "heute 19:00", "morgen 09:00", "Mo 09:00" */
export function atText(a: At): string {
  const w = a.offset === 0 ? 'heute' : a.offset === 1 ? 'morgen' : NAMES[a.day]!;
  return `${w} ${clock(a.minute)}`;
}
/** Headline for the place page. */
export function stateText(s: OpenState): string {
  switch (s.state) {
    case 'open': return s.until ? `Geöffnet · bis ${s.until.offset === 0 || (s.until.offset === 1 && s.until.minute < 360) ? clock(s.until.minute) : atText(s.until) /* "bis 03:00" after midnight, not "bis morgen 03:00" */} Uhr` : 'Geöffnet';
    case 'closed': return s.next ? `Geschlossen · öffnet ${atText(s.next)} Uhr` : 'Geschlossen';
    default: return 'Öffnungszeiten unbekannt';
  }
}

// ---- time zone and public holidays ----
const pad = (n: number) => String(n).padStart(2, '0');
/** Civil date and clock in a time zone. */
export function zoned(date: Date, timeZone: string): { y: number; m: number; d: number; day: Day; minute: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(date).map((x) => [x.type, x.value]));
  const day = DAYS.indexOf({ Mon: 'Mo', Tue: 'Tu', Wed: 'We', Thu: 'Th', Fri: 'Fr', Sat: 'Sa', Sun: 'Su' }[p.weekday as string]!) as Day;
  return { y: +p.year!, m: +p.month!, d: +p.day!, day, minute: +p.hour! * 60 + +p.minute! };
}

function easter(y: number): Date {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mon = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(y, mon - 1, day));
}

/** Public holidays in Germany per state code (BE, HE …) as `MM-DD` keys of one year. Only what differs by state is listed. */
export function germanHolidays(y: number, state: string): Set<string> {
  const out = new Set<string>(['01-01', '05-01', '10-03', '12-25', '12-26']);
  const e = easter(y);
  const rel = (n: number) => {
    const d = new Date(e.getTime() + n * 86400000);
    out.add(`${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`);
  };
  [-2, 1, 39, 50].forEach(rel); // Karfreitag, Ostermontag, Himmelfahrt, Pfingstmontag
  if (['BW', 'BY', 'ST'].includes(state)) out.add('01-06');
  if (['BE'].includes(state)) out.add('03-08');
  if (['BB', 'MV', 'SN', 'ST', 'TH', 'SH', 'HH', 'HB', 'NI'].includes(state)) out.add('10-31');
  if (['BW', 'BY', 'HE', 'NW', 'RP', 'SL'].includes(state)) rel(60); // Fronleichnam
  if (['BW', 'BY', 'NW', 'RP', 'SL'].includes(state)) out.add('11-01');
  if (['SL', 'BY'].includes(state)) out.add('08-15');
  if (state === 'TH') out.add('09-20');
  if (state === 'SN') {
    const b = new Date(Date.UTC(y, 10, 22));
    b.setUTCDate(b.getUTCDate() - ((b.getUTCDay() + 4) % 7 || 7)); // Buß- und Bettag: Wednesday before 23 Nov
    out.add(`${pad(b.getUTCMonth() + 1)}-${pad(b.getUTCDate())}`);
  }
  return out;
}

/** The place's "now": call with the time zone and the holiday set of the place's state. */
export function momentAt(date: Date, timeZone: string, state: string): Moment {
  const z = zoned(date, timeZone);
  const cache = new Map<number, Set<string>>();
  return {
    day: z.day,
    minute: z.minute,
    holiday: (offset) => {
      const d = new Date(Date.UTC(z.y, z.m - 1, z.d + offset));
      const y = d.getUTCFullYear();
      let s = cache.get(y);
      if (!s) cache.set(y, (s = germanHolidays(y, state)));
      return s.has(`${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`);
    },
  };
}
