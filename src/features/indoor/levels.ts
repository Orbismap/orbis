// The `level` / `repeat_on` tags of OpenStreetMap (Simple Indoor Tagging): lists "0;1", ranges "0-2" and "-4--2", decimals "-0.5". Pure.

/** a range spanning more levels than this is a mistake, not a building */
const MAX_RANGE = 40;
const MAX_LEVEL = 200;
const NUMBER = /^-?\d+(?:\.\d+)?$/;
const RANGE = /^(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)$/;

const sane = (n: number) => Math.abs(n) <= MAX_LEVEL;

/** The levels of one tag value, sorted, each once; parts that are not understood are skipped. */
export function parseLevels(value: unknown): number[] {
  if (typeof value !== 'string' && typeof value !== 'number') return [];
  const out = new Set<number>();
  for (const raw of String(value).split(';')) {
    const part = raw.trim();
    if (NUMBER.test(part)) {
      const n = Number(part);
      if (sane(n)) out.add(n || 0); // "-0" is 0
      continue;
    }
    const m = RANGE.exec(part);
    if (!m) continue;
    const a = Number(m[1]), b = Number(m[2]);
    const lo = Math.min(a, b), hi = Math.max(a, b);
    if (!sane(lo) || !sane(hi) || hi - lo > MAX_RANGE) continue;
    out.add(lo || 0);
    out.add(hi || 0);
    for (let n = Math.floor(lo) + 1; n < hi; n++) out.add(n || 0);
  }
  return [...out].sort((a, b) => a - b);
}

/** The levels a feature is on: `level` and `repeat_on` together. */
export function featureLevels(tags: Readonly<Record<string, unknown>>): number[] {
  const both = [...parseLevels(tags.level), ...parseLevels(tags.repeat_on)];
  return [...new Set(both)].sort((a, b) => a - b);
}

/** A level is drawn with the shown level `shown` when it lies on it or on a half level above it (below the next full one). */
export const onShownLevel = (level: number, shown: number) => level >= shown - 1e-9 && level < shown + 1 - 1e-9;

/** a level in words */
export function levelTitle(level: number): string {
  if (!Number.isInteger(level)) return `Ebene ${levelName(level)}`;
  return level === 0 ? 'Erdgeschoss' : level < 0 ? `${-level}. Untergeschoss` : `${level}. Obergeschoss`;
}

/** the short name of a level: EG, U1, 1.; half levels as numbers */
export function levelName(level: number): string {
  if (!Number.isInteger(level)) return String(level).replace('.', ',');
  return level === 0 ? 'EG' : level < 0 ? `U${-level}` : `${level}.`;
}
