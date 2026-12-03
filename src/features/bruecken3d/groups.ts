// Which bridges are solved together. The deck heights of Orbis Pro (`pro/bruecken/scene.ts`) come from a solver that looks at neighbours: pieces
// that meet end to end share one profile, decks side by side (the two carriageways, a sidewalk) are joined to one, a deck over another clears it.
// A bridge solved with some of its neighbours missing comes out different, so the source works in groups: the pieces that can influence each other
// by those rules. A group is published whole, once the tiles it stands on are all there, and what comes out depends on nothing but the group.
// This file knows the reach of the rules (and is generous: two pieces taken for neighbours that are none only make a bigger group).
import type { BridgeHints, BridgeSample } from '../../ext/types';
import type { LngLat } from './chains';

/** decks side by side are neighbours up to this gap between their edges (m): the sidewalk of a road (16), a footway along it (22), two carriageways (6) */
const NEIGHBOUR_GAP_M = 22;
/** decks that overlap in the plan are neighbours (they cross, fork, lie over each other): the edges closer than this, which allows for the sampling below (m) */
const OVERLAP_GAP_M = 4;
/** the points of a line are looked at this far apart (m) */
const SAMPLE_M = 6;
/** lines running at less than this angle's cosine to each other do not run side by side */
const PARALLEL_COS = 0.85;
/** how far from a bridge's line anything that makes it a neighbour can lie (m): the widest deck's width and the two gaps */
export const GROUP_REACH_M = NEIGHBOUR_GAP_M + 2 * 20 + OVERLAP_GAP_M;

const M_PER_DEG = 111_320;
/** cell of the grid the lines are looked up in (degrees of latitude: some 55 m) */
const CELL_DEG = 0.0005;

interface Sampled { b: BridgeSample; half: number; pts: { x: number; y: number; tx: number; ty: number }[]; box: [number, number, number, number] }

/** a line's points about SAMPLE_M apart, each with the unit direction of its segment (east, north: a local metre frame at the point) */
function sample(b: BridgeSample): Sampled {
  const pts: Sampled['pts'] = [];
  const box: Sampled['box'] = [Infinity, Infinity, -Infinity, -Infinity];
  const line = b.line;
  for (let i = 0; i < line.length; i++) {
    const [x, y] = line[i]!;
    box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
    if (i === 0) continue;
    const [px, py] = line[i - 1]!;
    const kx = M_PER_DEG * Math.cos((((y + py) / 2) * Math.PI) / 180);
    const dx = (x - px) * kx, dy = (y - py) * M_PER_DEG, len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const n = Math.max(1, Math.ceil(len / SAMPLE_M));
    for (let k = i === 1 ? 0 : 1; k <= n; k++) pts.push({ x: px + ((x - px) * k) / n, y: py + ((y - py) * k) / n, tx: dx / len, ty: dy / len });
  }
  return { b, half: b.widthM / 2, pts, box };
}

/** whether two bridges can influence each other in the solver (see the top of the file) */
function neighbours(a: Sampled, b: Sampled): boolean {
  // the gap between the edges, by the distance between the lines
  const overlap = a.half + b.half + OVERLAP_GAP_M;
  // a railway is joined to railways only, a footway to a road (or footway) beside it
  const side = (a.b.kind === 'rail') === (b.b.kind === 'rail') ? a.half + b.half + NEIGHBOUR_GAP_M : 0;
  const reach = Math.max(overlap, side);
  for (const p of a.pts) {
    for (const q of b.pts) {
      const dy = (q.y - p.y) * M_PER_DEG;
      if (Math.abs(dy) > reach) continue;
      const dx = (q.x - p.x) * M_PER_DEG * Math.cos((((p.y + q.y) / 2) * Math.PI) / 180);
      const d = Math.hypot(dx, dy);
      if (d <= overlap || (d <= side && Math.abs(p.tx * q.tx + p.ty * q.ty) >= PARALLEL_COS)) return true;
    }
  }
  return false;
}

/** the geometry of a bridge as a string, rounded to 1e-7 degrees (about a centimetre): the same on every run */
export const lineKey = (line: readonly LngLat[]) => line.map((c) => `${Math.round(c[0] * 1e7)},${Math.round(c[1] * 1e7)}`).join(' ');
/** what the hints say of a bridge, as a string: empty without hints (a bridge's key is then what it was before there were any) */
export const hintKey = (h?: BridgeHints): string => (h ? `|h:${h.outline?.id ?? ''}:${h.height ?? ''}:${h.clearance ?? ''}:${h.structure ?? ''}:${h.support ?? ''}:${h.outline?.rings.map(lineKey).join(';') ?? ''}` : '');
/** what makes a bridge the same bridge: its kind, layer, width, geometry and what the hints say of it */
export const memberKey = (b: Pick<BridgeSample, 'kind' | 'layer' | 'widthM' | 'line' | 'hints'>) => `${b.kind}|${b.layer}|${b.widthM}|${lineKey(b.line)}${hintKey(b.hints)}`;

/** FNV-1a, twice with different starts: 64 bits as 16 hex digits */
export function hash64(s: string): string {
  let a = 2166136261, b = 0x9747b28c;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b ^ c, 2246822519); b ^= b >>> 13; }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/**
 * The groups of bridges that are solved together: pieces that meet end to end (`joins`), and those that lie side by side or overlap (see the top
 * of the file). Tunnels have a group each. Pieces under one outline (`hints`) are one group. Every group comes in the same order whatever the order of the input (members by `memberKey`, groups by
 * their id) and has an id that is the hash of its members' geometry.
 */
export function bridgeGroups(samples: readonly BridgeSample[]): { id: string; members: BridgeSample[] }[] {
  const order = samples.map((_, i) => i).sort((i, j) => { const a = memberKey(samples[i]!), b = memberKey(samples[j]!); return a < b ? -1 : a > b ? 1 : 0; });
  const list = order.map((i) => samples[i]!);
  const parent = list.map((_, k) => k);
  const find = (k: number): number => { while (parent[k] !== k) { parent[k] = parent[parent[k]!]!; k = parent[k]!; } return k; };
  const union = (a: number, b: number) => { const [x, y] = [find(a), find(b)]; if (x !== y) parent[Math.max(x, y)] = Math.min(x, y); };

  const index = new Map<string, number>();
  list.forEach((b, k) => { if (!b.tunnel && !index.has(b.id)) index.set(b.id, k); });
  list.forEach((b, k) => { for (const j of b.joins.flat()) { const o = index.get(j.id); if (o !== undefined && !b.tunnel) union(k, o); } });
  // under one outline (`man_made=bridge`): the pieces of one bridge, whatever lies between them
  const outlines = new Map<string, number>();
  list.forEach((b, k) => { const id = b.tunnel ? undefined : b.hints?.outline?.id; if (id === undefined) return; const o = outlines.get(id); if (o === undefined) outlines.set(id, k); else union(k, o); });

  // side by side and overlapping: a grid of cells, each line in the cells of its box (widened by the reach), candidates are those that share one
  const sampled = list.map((b) => (b.tunnel ? null : sample(b)));
  const cells = new Map<string, number[]>();
  const around = (s: Sampled) => {
    const padLat = GROUP_REACH_M / M_PER_DEG, padLng = GROUP_REACH_M / (M_PER_DEG * Math.max(0.05, Math.cos((Math.max(Math.abs(s.box[1]), Math.abs(s.box[3])) * Math.PI) / 180)));
    return [Math.floor((s.box[0] - padLng) / (CELL_DEG * 2)), Math.floor((s.box[2] + padLng) / (CELL_DEG * 2)), Math.floor((s.box[1] - padLat) / CELL_DEG), Math.floor((s.box[3] + padLat) / CELL_DEG)] as const;
  };
  sampled.forEach((s, k) => {
    if (!s || !s.pts.length) return;
    const [x0, x1, y0, y1] = around(s);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) (cells.get(`${x},${y}`) ?? cells.set(`${x},${y}`, []).get(`${x},${y}`)!).push(k);
  });
  const tried = new Set<number>();
  for (const members of cells.values()) {
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const a = members[i]!, b = members[j]!;
        if (find(a) === find(b)) continue;
        const pair = a * list.length + b;
        if (tried.has(pair)) continue;
        tried.add(pair);
        if (neighbours(sampled[a]!, sampled[b]!)) union(a, b);
      }
    }
  }

  const groups = new Map<number, BridgeSample[]>();
  list.forEach((b, k) => { const r = find(k); (groups.get(r) ?? groups.set(r, []).get(r)!).push(b); });
  return [...groups.values()].map((members) => ({ id: hash64(members.map(memberKey).join('\n')), members })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
