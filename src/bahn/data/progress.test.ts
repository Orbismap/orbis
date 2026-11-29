import { describe, expect, it } from 'vitest';
import { passTimes, position, rails } from './progress';
import type { Call } from './types';

const MIN = 60_000;
const call = (planned: number, delayMin: number | null = null): Call => ({
  name: `${planned}`,
  time: { planned: planned * MIN, actual: (planned + (delayMin ?? 0)) * MIN, delayMin },
});

describe('progress', () => {
  const calls = [call(0), call(10), call(20), call(40)];
  it('moves between the stops with the clock', () => {
    expect(position(calls, -5 * MIN)).toBe(0);
    expect(position(calls, 15 * MIN)).toBe(1.5);
    expect(position(calls, 30 * MIN)).toBe(2.5);
    expect(position(calls, 90 * MIN)).toBe(3);
  });
  it('shifts stops without their own real time with the delay at both ends', () => {
    expect(passTimes([call(0, 4), call(10), call(40, 8)])).toEqual([4 * MIN, 15 * MIN, 48 * MIN]);
  });
  it('fills the line up to the position, half by half', () => {
    const { rows } = rails(1.25, 4, false);
    expect(rows[1]).toEqual({ passed: true, top: 1, bottom: 0.5 });
    expect(rows[2]).toEqual({ passed: false, top: 0, bottom: 0 });
  });
  it('spreads the way over the collapsed list', () => {
    const half = rails(1.5, 4, true);
    expect([half.rows[0]!.bottom, half.middle, half.rows[1]!.top]).toEqual([1, 0.5, 0]);
  });
});
