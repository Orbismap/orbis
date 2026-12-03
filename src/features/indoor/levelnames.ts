// What the levels of a venue are called: the short name the place itself uses (`level:ref`, or the name of an `indoor=level` outline) and a
// line saying what is there (a corridor named as a level, the tracks). Pure.
import { parseLevels } from './levels';
import type { OsmObject } from './osm';
import type { PlatformEdge } from './tracks';

export interface LevelNames {
  /** short name as signed on site; undefined where the data names none */
  ref?: string;
  caption: string;
}

const REF_MAX = 12;
const LEVEL_WORDS = /ebene|geschoss|etage/i;

const commonest = (values: readonly string[]): string | undefined => {
  const count = new Map<string, number>();
  for (const v of values) count.set(v, (count.get(v) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
};

/** "Gleis 5", "Gleis 1–8" */
export function trackRange(refs: readonly string[]): string {
  const sorted = [...new Set(refs.flatMap((r) => r.split(';')).map((r) => r.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de', { numeric: true }));
  if (!sorted.length) return '';
  return sorted.length === 1 ? `Gleis ${sorted[0]}` : `Gleis ${sorted[0]}–${sorted[sorted.length - 1]}`;
}

export function levelNames(objects: readonly OsmObject[], levels: readonly number[], edges: readonly PlatformEdge[]): Map<number, LevelNames> {
  const onOne = objects.flatMap((o) => {
    const own = parseLevels(o.tags.level);
    return own.length === 1 ? [{ level: own[0]!, tags: o.tags }] : [];
  });
  return new Map(levels.map((level) => {
    const here = onOne.filter((o) => o.level === level);
    const ref = commonest(here.flatMap((o) => {
      const v = String(o.tags['level:ref'] ?? (o.tags.indoor === 'level' ? o.tags.name ?? '' : '')).trim();
      return v && v.length <= REF_MAX ? [v] : [];
    }));
    const named = commonest(here.flatMap((o) => (['corridor', 'area', 'level'].includes(String(o.tags.indoor)) && LEVEL_WORDS.test(String(o.tags.name ?? '')) ? [String(o.tags.name)] : [])));
    const tracks = trackRange(edges.filter((e) => e.level === level).map((e) => e.ref));
    return [level, { ...(ref ? { ref } : {}), caption: [named, tracks].filter(Boolean).join(' · ') }];
  }));
}
