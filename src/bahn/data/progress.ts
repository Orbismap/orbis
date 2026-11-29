import type { Call, Time } from './types';

/** Wie weit eine Fahrt gekommen ist, nach der Uhrzeit (nicht nach GPS). */

const shift = (t: Time): number => t.actual - t.planned;

/**
 * Die Zeit, zu der jeder Halt erreicht wird; beim ersten die Abfahrt. Die DB-Echtzeit gibt es nur am Ein- und Ausstieg:
 * Zwischenhalte ohne eigene Echtzeit werden dazwischen anteilig mitverschoben.
 */
export function passTimes(calls: Call[]): number[] {
  const first = calls[0]!.time;
  const last = calls[calls.length - 1]!.time;
  const span = last.planned - first.planned;
  let before = -Infinity;
  return calls.map((c) => {
    const share = span > 0 ? (c.time.planned - first.planned) / span : 0;
    const t = c.time.delayMin !== null ? c.time.actual : c.time.planned + shift(first) + (shift(last) - shift(first)) * share;
    before = Math.max(before, Number.isFinite(t) ? t : before);
    return before;
  });
}

/** Position in Halten: 0 = am Start, 1,5 = halb zwischen dem zweiten und dritten Halt, `calls - 1` = am Ziel. */
export function position(calls: Call[], now: number): number {
  const t = passTimes(calls);
  if (now <= t[0]!) return 0;
  for (let i = 1; i < t.length; i++) {
    if (now < t[i]!) return i - 1 + (now - t[i - 1]!) / (t[i]! - t[i - 1]!);
  }
  return calls.length - 1;
}

/** Die Linie neben einem Halt: wie viel der oberen und unteren Hälfte gefahren ist (0 bis 1). */
export interface Rail {
  /** Der Halt ist erreicht. */
  passed: boolean;
  top?: number;
  bottom?: number;
}

const clamp = (v: number): number => Math.min(1, Math.max(0, v));

/**
 * Die Linie für eine Liste mit allen Halten (`collapsed` = false) oder nur Start, "Zwischenhalte" und Ziel. Eingeklappt
 * liegt das mittlere Stück (`middle`) zwischen den beiden Zeilen.
 */
export function rails(pos: number, count: number, collapsed: boolean): { rows: Rail[]; middle?: number } {
  const end = count - 1;
  if (collapsed && count > 2) {
    // halbe Zeile, Knopf, halbe Zeile: so verteilt sich auch die ganze Strecke darauf
    const q = pos / end;
    return {
      rows: [{ passed: true, bottom: clamp(q / 0.25) }, { passed: pos >= end, top: clamp((q - 0.75) / 0.25) }],
      middle: clamp((q - 0.25) / 0.5),
    };
  }
  return {
    rows: Array.from({ length: count }, (_, i) => ({
      passed: pos >= i,
      top: i > 0 ? clamp(2 * (pos - (i - 1)) - 1) : undefined,
      bottom: i < end ? clamp(2 * (pos - i)) : undefined,
    })),
  };
}
