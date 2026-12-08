import { describe, expect, it } from 'vitest';
import type { BridgeSample } from '../../ext/types';
import type { RoadHint } from '../../render/roadwidth';
import { DECK_KERBS_M, roadWidths } from './roadwidths';

const LINE: [number, number][] = [[13.4, 52.5], [13.401, 52.5]];
const deck = (o: Partial<BridgeSample> = {}) => ({ id: 'b', group: '', line: LINE, kind: 'road', widthM: 10.5 + DECK_KERBS_M, layer: 1, mid: 'a', tunnel: false, ...o }) as BridgeSample;
const way = (o: Partial<RoadHint> = {}): RoadHint => ({ highway: 'secondary', line: LINE, layer: 1, width: 15, ...o });

describe('roadWidths', () => {
  it('gives a road deck the width of the street on it, with its kerbs', () => {
    const b = deck();
    roadWidths([b], [way()], new Map([[b, 'secondary']]));
    expect(b.widthM).toBe(15 + DECK_KERBS_M);
  });
  it('a bridge way without its layer tagged counts; a tunnel, a way below ground, another class or a piece without a class do not', () => {
    const plain = deck();
    roadWidths([plain], [way({ layer: undefined })], new Map([[plain, 'secondary']]));
    expect(plain.widthM).toBe(15 + DECK_KERBS_M);
    const kept = [deck({ tunnel: true }), deck(), deck(), deck()];
    roadWidths(kept, [way()], new Map([[kept[0]!, 'secondary'], [kept[2]!, 'primary']]));
    roadWidths([kept[3]!], [way({ layer: -1 })], new Map([[kept[3]!, 'secondary']]));
    expect(kept.map((b) => b.widthM)).toEqual(Array(4).fill(10.5 + DECK_KERBS_M));
  });
});
