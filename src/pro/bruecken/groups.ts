// The bridges grouped as the solver takes them. The base publishes whole groups (`BridgeSample.group`: pieces that meet, decks side by side or over
// each other, found by `features/bruecken3d/groups.ts`); each is solved on its own (scene.ts), and a group that was solved once is not solved
// again: its key says everything that goes into the solution. This file stands apart from the base (the extension only knows the contract), which is
// why the few lines of the geometry key are written again here.
import type { BridgeSample } from '../../ext/types';

/**
 * Changes whenever the solver (profile.ts, and the steps of scene.ts that make the heights, the widths, the parapets and the piers) gives another
 * result for the same input (2: the hints of the OSM hint tiles, which are part of every key; 3: the ground under a deck is read without the bridge, `freeground.ts`): it is part of every group's key, so that nothing solved before is taken for the new solution.
 */
export const SOLVER_VERSION = 6;

/** a group of bridges that are solved together: `members` in a fixed order, `key` for the cache */
export interface Group { key: string; members: BridgeSample[] }

const round7 = (line: readonly (readonly [number, number])[]) => line.map((c) => `${Math.round(c[0] * 1e7)},${Math.round(c[1] * 1e7)}`).join(' ');
/** everything of a bridge that goes into the solution, as a string: geometry on a grid of a centimetre, what it is, what it has to clear, its area */
const memberKey = (b: BridgeSample) => [
  b.kind, b.layer, b.widthM, b.grounded[0] ? 1 : 0, b.grounded[1] ? 1 : 0, round7(b.line),
  b.needs.map((n) => `${n.on}${Math.round(n.from * 100)}-${Math.round(n.to * 100)}@${Math.round(n.clr * 100)}`).join(','), b.area ? round7(b.area) : '',
].join('|') + hintKey(b);

/** what the hint tiles say of a bridge, as far as the solution depends on it (empty without hints: such a bridge's key is what it was before there were any) */
const hintKey = (b: BridgeSample) => {
  const h = b.hints;
  return h ? `|h:${h.outline?.id ?? ''}:${h.height ?? ''}:${h.clearance ?? ''}:${h.structure ?? ''}:${h.support ?? ''}:${h.outline?.rings.map(round7).join(';') ?? ''}` : '';
};

/** FNV-1a, twice with different starts: 64 bits as 16 hex digits */
function hash64(s: string): string {
  let a = 2166136261, b = 0x9747b28c;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b ^ c, 2246822519); b ^= b >>> 13; }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/**
 * The bridges (not the tunnels) by the group the base put them in. Every group has its members in the order of their keys, and the groups come in the
 * order of their keys, so that what comes out does not depend on the order the bridges arrived in. The key is the hash of the members' keys and the
 * solver's version.
 */
export function bridgeGroups(samples: readonly BridgeSample[]): Group[] {
  const by = new Map<string, { b: BridgeSample; k: string }[]>();
  for (const b of samples) if (!b.tunnel) (by.get(b.group) ?? by.set(b.group, []).get(b.group)!).push({ b, k: memberKey(b) });
  const out: Group[] = [];
  for (const list of by.values()) {
    list.sort((x, y) => (x.k < y.k ? -1 : x.k > y.k ? 1 : 0));
    out.push({ key: hash64(`${SOLVER_VERSION}\n${list.map((m) => m.k).join('\n')}`), members: list.map((m) => m.b) });
  }
  return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}
