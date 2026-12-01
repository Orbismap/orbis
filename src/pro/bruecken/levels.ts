// The height of a bridge's deck at its two ends. A long bridge is mapped in several pieces (the Golden Gate Bridge's spans and approaches are separate
// ways): only where a piece meets the road at ground level is its end on the ground, an end that meets another piece is somewhere in the air.
// So the heights are worked out for the pieces that hang together as one: the ground ends hold the ground's height (lifted a little), and the
// ends between pieces take the height the pieces beside them ask for (every end between two others is their weighted mean, by length: along a
// plain run that is a straight ramp from one ground end to the other, at a fork the branches share it).

export interface LevelChain {
  id: string;
  /** length of the piece in metres */
  length: number;
  /** whether each end meets the road at ground level */
  grounded: [boolean, boolean];
  /** the ends of other pieces that meet the start and the end */
  joins: [{ id: string; end: 0 | 1 }[], { id: string; end: 0 | 1 }[]];
  /** the height of the ground at each end (m); read only where `grounded` */
  ground: [number, number];
}

/** how far a deck rests above the ground it meets (m) */
export const REST_M = 0.12;

/**
 * Heights [start, end] per piece id, for the pieces that hang together with a ground end somewhere. A piece with no ground end anywhere in its
 * run is not in the result (the caller falls back to the ground under its own ends).
 */
export function solveLevels(chains: readonly LevelChain[]): Map<string, [number, number]> {
  const byId = new Map(chains.map((c) => [c.id, c]));
  // nodes: the ends that meet each other are one
  const parent = new Map<string, string>();
  const nodeOf = (id: string, end: 0 | 1) => `${id}#${end}`;
  const find = (k: string): string => {
    let r = k;
    while (parent.get(r) !== r && parent.has(r)) r = parent.get(r)!;
    if (!parent.has(r)) parent.set(r, r);
    return r;
  };
  const union = (a: string, b: string) => { const [x, y] = [find(a), find(b)]; if (x !== y) parent.set(x, y); };
  for (const c of chains) {
    for (const end of [0, 1] as const) {
      find(nodeOf(c.id, end));
      for (const j of c.joins[end]) if (byId.has(j.id)) union(nodeOf(c.id, end), nodeOf(j.id, j.end));
    }
  }
  const known = new Map<string, number[]>();
  for (const c of chains) {
    for (const end of [0, 1] as const) {
      if (!c.grounded[end]) continue;
      const k = find(nodeOf(c.id, end));
      (known.get(k) ?? known.set(k, []).get(k)!).push(c.ground[end] + REST_M);
    }
  }
  const value = new Map<string, number>();
  for (const [k, v] of known) value.set(k, v.reduce((a, b) => a + b, 0) / v.length);

  // the pieces hang together through nodes: components of the graph of nodes and pieces
  const comp = new Map<string, string>();
  const cparent = new Map<string, string>();
  const cfind = (k: string): string => { let r = k; while (cparent.has(r) && cparent.get(r) !== r) r = cparent.get(r)!; if (!cparent.has(r)) cparent.set(r, r); return r; };
  for (const c of chains) {
    const [a, b] = [find(nodeOf(c.id, 0)), find(nodeOf(c.id, 1))];
    const [x, y] = [cfind(a), cfind(b)];
    if (x !== y) cparent.set(x, y);
  }
  for (const c of chains) for (const end of [0, 1] as const) { const n = find(nodeOf(c.id, end)); comp.set(n, cfind(n)); }
  const anchored = new Set<string>();
  for (const k of value.keys()) anchored.add(comp.get(k)!);

  // the unknown nodes of a component with an anchor: the mean of their neighbours, weighted by 1 / length, until it settles
  const free = [...comp.keys()].filter((n) => !value.has(n) && anchored.has(comp.get(n)!));
  const near = new Map<string, { n: string; w: number }[]>();
  for (const c of chains) {
    const [a, b] = [find(nodeOf(c.id, 0)), find(nodeOf(c.id, 1))];
    if (a === b) continue;
    const w = 1 / Math.max(1, c.length);
    (near.get(a) ?? near.set(a, []).get(a)!).push({ n: b, w });
    (near.get(b) ?? near.set(b, []).get(b)!).push({ n: a, w });
  }
  // start from the nearest known value in the component so that the iteration is short
  const seed = new Map<string, number>();
  for (const k of value.keys()) { const c = comp.get(k)!; if (!seed.has(c)) seed.set(c, value.get(k)!); }
  const now = new Map<string, number>(value);
  for (const n of free) now.set(n, seed.get(comp.get(n)!)!);
  for (let pass = 0; pass < 400; pass++) {
    let move = 0;
    for (const n of free) {
      const around = near.get(n) ?? [];
      let sw = 0, sv = 0;
      for (const o of around) { sw += o.w; sv += o.w * now.get(o.n)!; }
      if (!sw) continue;
      const v = sv / sw;
      move = Math.max(move, Math.abs(v - now.get(n)!));
      now.set(n, v);
    }
    if (move < 1e-4) break;
  }

  const out = new Map<string, [number, number]>();
  for (const c of chains) {
    const [a, b] = [find(nodeOf(c.id, 0)), find(nodeOf(c.id, 1))];
    if (now.has(a) && now.has(b)) out.set(c.id, [now.get(a)!, now.get(b)!]);
  }
  return out;
}
