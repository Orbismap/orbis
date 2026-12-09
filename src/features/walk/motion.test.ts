import { describe, expect, it } from 'vitest';
import { doubleSpeed, doubleTap, moveVertical, nudgeSpeed, type Lift, type Vertical } from './motion';

const none: Lift = { up: false, down: false, fast: false };
const standing: Vertical = { feet: 0, vy: 0, flying: false, grounded: true };
/** Runs `seconds` at 60 frames and returns the end and the highest point. */
function run(s: Vertical, input: Lift, seconds: number, floor = 0) {
  let top = s.feet;
  for (let t = 0; t < seconds; t += 1 / 60) {
    s = moveVertical(s, input, floor, 400, 1 / 60);
    top = Math.max(top, s.feet);
  }
  return { s, top };
}

describe('moveVertical', () => {
  it('jumps about 1.25 m and lands again', () => {
    const jumped = moveVertical(standing, { ...none, up: true }, 0, 400, 1 / 60);
    const { s, top } = run(jumped, none, 1);
    expect(top).toBeGreaterThan(1.1);
    expect(top).toBeLessThan(1.3);
    expect(s).toEqual(standing);
  });

  it('follows a slope without leaving the ground, but falls off a roof', () => {
    expect(moveVertical(standing, none, -0.3, 400, 1 / 60)).toMatchObject({ feet: -0.3, grounded: true });
    const off = moveVertical({ ...standing, feet: 10 }, none, 0, 400, 1 / 60);
    expect(off.grounded).toBe(false);
    expect(off.feet).toBeGreaterThan(9.9);
  });

  it('holds its height in flight and climbs and sinks on demand', () => {
    const air: Vertical = { feet: 20, vy: 0, flying: true, grounded: false };
    expect(run(air, none, 2).s.feet).toBe(20);
    expect(run(air, { ...none, up: true }, 1).s.feet).toBeGreaterThan(27);
    expect(run(air, { ...none, down: true }, 1).s.feet).toBeLessThan(13);
  });

  it('ends the flight when it comes down on the floor', () => {
    const air: Vertical = { feet: 2, vy: 0, flying: true, grounded: false };
    expect(run(air, { ...none, down: true }, 1).s).toMatchObject({ feet: 0, flying: false, grounded: true });
  });
});

describe('speed', () => {
  it('grows and shrinks by scrolling, within limits', () => {
    expect(nudgeSpeed(1, 100)).toBeCloseTo(1.22, 2);
    expect(nudgeSpeed(1, -100)).toBeCloseTo(0.82, 2);
    expect(nudgeSpeed(8, 100)).toBe(8);
    expect(nudgeSpeed(0.25, -100)).toBe(0.25);
  });

  it('steps to the next double or half, also from in between', () => {
    expect(doubleSpeed(1, 1)).toBe(2);
    expect(doubleSpeed(1.22, 1)).toBe(2);
    expect(doubleSpeed(1.22, -1)).toBe(1);
    expect(doubleSpeed(0.5, -1)).toBe(0.25);
    expect(doubleSpeed(8, 1)).toBe(8);
  });
});

describe('doubleTap', () => {
  it('counts two quick presses of the same key, once', () => {
    const tap = doubleTap();
    expect(tap('Space', 1000)).toBe(false);
    expect(tap('Space', 1200)).toBe(true);
    expect(tap('Space', 1300)).toBe(false);
    expect(tap('KeyW', 1400)).toBe(false);
    expect(tap('Space', 2000)).toBe(false);
  });
});
