// The painted lines of the streets: the pattern of each kind, for the flat map and (the same table, `pro/bruecken/deck.ts`; `ext/arrows.both.test.ts` keeps
// the two alike) for the 3D streets. a to d: lane and centre lines with rising dashes, s: solid; the others come from surveys only: t stop line, y give-way
// line, x edge of a signalled crossing, g guide line across a junction, e thin edge (cycle lane, outline of a hatched area), u bus lane, p parking bay.
export type MarkKind = 'a' | 'b' | 'c' | 'd' | 's' | 't' | 'y' | 'x' | 'g' | 'e' | 'u' | 'p';

/** dash, gap (0: solid) and width of the paint in metres */
export const MARK_PATTERN: Record<MarkKind, [dash: number, gap: number, width: number]> = {
  a: [3, 6, 0.18], b: [4, 8, 0.18], c: [6, 12, 0.18], d: [2, 6, 0.18], s: [1e6, 0, 0.18],
  t: [1e6, 0, 0.5], y: [0.5, 0.25, 0.5], x: [0.5, 0.25, 0.14], g: [1, 1, 0.14], e: [1e6, 0, 0.12], u: [1e6, 0, 0.25], p: [1e6, 0, 0.1],
};
/** the kinds the network itself makes (on every level); the rest lies on the ground */
export const NET_KINDS: readonly MarkKind[] = ['a', 'b', 'c', 'd', 's'];
