import { describe, expect, it } from 'vitest';
import type { BridgeSample } from '../../ext/types';
import type { XY } from './deck';
import { samplePiece, solvePieces } from './scene';

const bridge = (id: string, layer: number, line: [number, number][]): BridgeSample => ({
  id, group: 'g', line, kind: 'path', widthM: 3, layer, mid: '', tunnel: false, portals: [false, false], grounded: [false, false], joins: [[], []], needs: [], approach: [null, null], area: null,
});
const piece = (b: BridgeSample) => samplePiece(b, (p) => [p[0], p[1]] as XY, () => 0);

describe('a deck that ends on another deck', () => {
  it('meets it there, also when it is mapped a layer higher, and is not taken to lead over it', () => {
    const under = piece(bridge('under', 1, [[-40, 0], [40, 0]]));
    const onto = piece(bridge('onto', 2, [[0, 0], [0, 15]]));
    solvePieces([under, onto]);
    const z = under.z[Math.round(under.z.length / 2)]!;
    expect(onto.z[0]).toBeCloseTo(z, 1);
    expect(Math.max(...onto.z)).toBeLessThan(z + 0.5);
    expect(onto.onDeck).toEqual([true, false]);
  });

  it('meets it on the same layer too, whichever of the two is solved first', () => {
    for (const flip of [false, true]) {
      const under = piece(bridge('under', 2, [[-40, 0], [40, 0]]));
      under.ground = under.ground.map(() => 4);
      const onto = piece(bridge('onto', 2, [[0, 0], [0, 15]]));
      solvePieces(flip ? [onto, under] : [under, onto]);
      expect(onto.z[0]).toBeCloseTo(under.z[Math.round(under.z.length / 2)]!, 1);
    }
  });

  it('still leads over one it crosses', () => {
    const under = piece(bridge('under', 1, [[-40, 0], [40, 0]]));
    const over = piece(bridge('over', 2, [[0, -20], [0, 20]]));
    solvePieces([under, over]);
    expect(Math.max(...over.z)).toBeGreaterThan(Math.max(...under.z) + 5);
    expect(over.onDeck).toBeUndefined();
  });
});
