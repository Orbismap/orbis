// Walk mode: the player walks on the Erkunden map at eye height. features/walk/controller.ts runs it.
import { signal } from '@preact/signals';

export const walkActive = signal(false);
/** Steering of the on-screen stick (touch), -1..1 each: forward is up, strafe is right. Read every frame. */
export const walkStick = { forward: 0, strafe: 0 };
