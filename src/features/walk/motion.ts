// Pure up and down of the walk mode, as in Minecraft's creative mode: jump, fall, and fly after a double tap on jump.
// Heights are metres above sea level, like the terrain's.
import { STEP_M } from './geometry';

/** Heavier than on earth, so that a jump feels quick and not floaty. */
const GRAVITY = 24;
const JUMP_M = 1.25;
const JUMP_V = Math.sqrt(2 * GRAVITY * JUMP_M);
const FALL_MAX = 50;
const CLIMB_MS = 9;
const CLIMB_FAST_MS = 24;
const TAP_MS = 300;

export interface Vertical { feet: number; vy: number; flying: boolean; grounded: boolean }
export interface Lift { up: boolean; down: boolean; fast: boolean; /** factor on the climbing speed */ scale?: number }

/** One step in time. `floor` is what is under the feet (ground or a roof), `ceiling` the height limit of flight. */
export function moveVertical(s: Vertical, input: Lift, floor: number, ceiling: number, dt: number): Vertical {
  if (s.flying) {
    const wanted = (Number(input.up) - Number(input.down)) * (input.fast ? CLIMB_FAST_MS : CLIMB_MS) * (input.scale ?? 1);
    const vy = s.vy + (wanted - s.vy) * (1 - Math.exp(-10 * dt));
    const feet = Math.max(floor, Math.min(ceiling, s.feet + vy * dt));
    // flying down onto something ends the flight
    const landed = feet <= floor && input.down && !input.up;
    return { feet, vy: feet <= floor ? Math.max(0, vy) : vy, flying: !landed, grounded: landed };
  }
  if (s.grounded && input.up) return fall({ ...s, vy: JUMP_V }, floor, dt);
  // on foot the feet stick to slopes and small steps; a bigger drop is a fall
  if (s.grounded && s.feet - floor <= STEP_M) return { feet: floor, vy: 0, flying: false, grounded: true };
  return fall(s, floor, dt);
}

function fall(s: Vertical, floor: number, dt: number): Vertical {
  const vy = Math.max(-FALL_MAX, s.vy - GRAVITY * dt);
  const feet = s.feet + vy * dt;
  return feet <= floor ? { feet: floor, vy: 0, flying: false, grounded: true } : { feet, vy, flying: false, grounded: false };
}

const SPEED_MIN = 0.25;
const SPEED_MAX = 8;

const clampSpeed = (speed: number) => Math.max(SPEED_MIN, Math.min(SPEED_MAX, speed));

/** The speed factor after scrolling or dragging by `px`, positive is faster. A notch of a mouse wheel (100) is about a fifth. */
export const nudgeSpeed = (speed: number, px: number): number => clampSpeed(speed * Math.exp(px * 0.002));

/** The next of ¼, ½, 1, 2, 4, 8 up (1) or down (-1). */
export const doubleSpeed = (speed: number, dir: 1 | -1): number => clampSpeed(2 ** (dir > 0 ? Math.floor(Math.log2(speed) + 0.01) + 1 : Math.ceil(Math.log2(speed) - 0.01) - 1));

/** Says for each key press whether it is the second of a quick pair. */
export function doubleTap() {
  const last = new Map<string, number>();
  return (key: string, now: number) => {
    const second = now - (last.get(key) ?? -Infinity) < TAP_MS;
    if (second) last.delete(key);
    else last.set(key, now);
    return second;
  };
}
