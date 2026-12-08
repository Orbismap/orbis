import { describe, expect, it } from 'vitest';
import { buildApron, onward, type DeckEnd, type Way } from './aprons';
import { DEFAULT_PALETTE as C, Soup, type XY } from './deck';

const end: DeckEnd = { at: [0, 0], out: [1, 0], left: 15, right: 11, z: 0.12 };
const way = (p: XY[], half = 1): Way => ({ p, half });
const build = (e: DeckEnd, ways: Way[], ground = 0) => { const out = new Soup(); return { ok: buildApron(out, e, ways, () => ground + 0.12, () => ground, C.path), out }; };
/** how far the top surface reaches to the side (north: +1) at x */
const reach = (out: Soup, x0: number, x1: number, side: number) => {
  let w = 0;
  for (let i = 0; i < out.pos.length; i += 3) if (out.pos[i]! >= x0 && out.pos[i]! <= x1) w = Math.max(w, side * out.pos[i + 1]!);
  return w;
};

describe('the way onto a wide bridge', () => {
  const { ok, out } = build(end, [way([[0, 0], [40, 0]])]);
  it('is as wide as the deck at its end, each side its own', () => {
    expect(ok).toBe(true);
    expect(reach(out, -0.01, 0.01, 1)).toBeCloseTo(15);
    expect(reach(out, -0.01, 0.01, -1)).toBeCloseTo(11);
  });
  it('curves in to the way and ends there', () => {
    expect(reach(out, 6, 7.5, 1)).toBeLessThan(7);
    expect(reach(out, 12.5, 12.7, 1)).toBeCloseTo(1, 0);
    expect(reach(out, 12.7, 99, 1)).toBe(0);
  });
  it('lies under the way', () => {
    for (let i = 2; i < out.pos.length; i += 3) expect(out.pos[i]!).toBeLessThan(0.12);
  });
});

describe('where there is none', () => {
  it('no way goes on, only one passing across', () => {
    expect(build(end, [way([[0, 0], [0, 30]])]).ok).toBe(false);
    expect(build(end, []).ok).toBe(false);
  });
  it('the deck is about as wide as the way, or another deck lies beside it', () => {
    expect(build({ ...end, left: 4, right: 4 }, [way([[0, 0], [30, 0]], 3)]).ok).toBe(false);
    expect(build({ ...end, left: null, right: null }, [way([[0, 0], [30, 0]])]).ok).toBe(false);
  });
  it('the deck end stands high over the ground', () => {
    expect(build({ ...end, z: 6 }, [way([[0, 0], [30, 0]])]).ok).toBe(false);
  });
});

describe('the way onward', () => {
  it('is followed through the next way straight on, whichever way round it is drawn', () => {
    const w = onward(end, [way([[0, 0], [8, 0]]), way([[30, 0], [8, 0]], 3), way([[8, 0], [8, 20]], 5)], 16)!;
    expect(w.half).toBe(1);
    expect(w.p[w.p.length - 1]).toEqual([30, 0]);
  });
});
