// The tiles give no widths, so a default one can be more than two carriageways side by side are apart: they then lie on each other, which
// flickers and leaves the junctions across them without an outline. Here such lines are made narrower, both by the same share.
import type { XY } from './roadgeom';

export interface BesideLine { pts: readonly XY[]; w: number; level: number; /** a oneway road: only those run side by side as carriageways */ takes: boolean }

/** nearer than this (m) two lines are not two carriageways (they meet, or are the same road) */
export const APART_MIN_M = 5;
const STEP_M = 4;
/** this many samples in a row must run alongside: a mere touch narrows nothing */
const RUN = 3;
/** headings within this (cosine) are parallel, in either direction */
const PARALLEL = Math.cos((18 * Math.PI) / 180);
const CELL = 24;

type Seg = { line: number; a: XY; b: XY };

/** The width of every line, in their order. */
export function widthsBeside(lines: readonly BesideLine[]): number[] {
  const cells = new Map<string, Seg[]>();
  lines.forEach((l, li) => {
    if (!l.takes) return;
    for (let i = 1; i < l.pts.length; i++) {
      const a = l.pts[i - 1]!, b = l.pts[i]!;
      for (let x = Math.floor(Math.min(a[0], b[0]) / CELL); x <= Math.floor(Math.max(a[0], b[0]) / CELL); x++) {
        for (let y = Math.floor(Math.min(a[1], b[1]) / CELL); y <= Math.floor(Math.max(a[1], b[1]) / CELL); y++) {
          const k = `${x},${y}`, list = cells.get(k);
          if (list) list.push({ line: li, a, b }); else cells.set(k, [{ line: li, a, b }]);
        }
      }
    }
  });
  /** the share of its width a line may keep at a place with this heading */
  const shareAt = (li: number, p: XY, t: XY): number => {
    const me = lines[li]!;
    let share = 1;
    const cx = Math.floor(p[0] / CELL), cy = Math.floor(p[1] / CELL);
    for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (const s of cells.get(`${x},${y}`) ?? []) {
      const other = lines[s.line]!;
      if (s.line === li || other.level !== me.level) continue;
      const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1], l2 = dx * dx + dy * dy;
      if (!l2 || Math.abs(dx * t[0] + dy * t[1]) < PARALLEL * Math.sqrt(l2)) continue;
      const u = ((p[0] - s.a[0]) * dx + (p[1] - s.a[1]) * dy) / l2;
      if (u < 0 || u > 1) continue; // not beside it: before or behind
      const d = Math.hypot(p[0] - s.a[0] - dx * u, p[1] - s.a[1] - dy * u);
      if (d >= APART_MIN_M) share = Math.min(share, (2 * d) / (me.w + other.w));
    }
    return share;
  };
  return lines.map((l, li) => {
    if (!l.takes) return l.w;
    const shares: number[] = [];
    for (let i = 1; i < l.pts.length; i++) {
      const a = l.pts[i - 1]!, b = l.pts[i]!, len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!len) continue;
      const t: XY = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
      const n = Math.ceil(len / STEP_M);
      for (let k = 0; k < n; k++) {
        const s = ((k + 0.5) * len) / n;
        shares.push(shareAt(li, [a[0] + t[0] * s, a[1] + t[1] * s], t));
      }
    }
    // the narrowest it stays for a whole run: over the runs, the least of their greatest shares
    let least = 1;
    for (let i = 0; i + RUN <= shares.length; i++) least = Math.min(least, Math.max(...shares.slice(i, i + RUN)));
    return Math.round(l.w * least * 10) / 10;
  });
}
