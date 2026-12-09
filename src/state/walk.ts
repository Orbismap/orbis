// Walk mode: the player walks on the Erkunden map at eye height. features/walk/controller.ts runs it.
import { signal } from '@preact/signals';

export const walkActive = signal(false);
export const walkFlying = signal(false);
/** Vertical field of view in degrees (MapLibre's own to begin with) and the factor on every speed. Both are kept between walks. */
export const walkFov = signal(36.87);
export const walkSpeed = signal(1);
/** Steering of the on-screen stick (touch), -1..1 each: forward is up, strafe is right. Read every frame. */
export const walkStick = { forward: 0, strafe: 0 };
