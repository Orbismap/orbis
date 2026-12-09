// Walk mode: the player walks on the Erkunden map at eye height. features/walk/controller.ts runs it.
import { signal } from '@preact/signals';
import type { UrlWalk } from '../core/url';

export const walkActive = signal(false);
/** Where the eyes are while walking, for the URL. */
export const walkAt = signal<UrlWalk | null>(null);
/** A spot a link asks for, until the walk has started there (features/walk/from-url.ts). */
export const walkWanted = signal<UrlWalk | null>(null);
export const walkFlying = signal(false);
/** Vertical field of view in degrees and the factor on every speed, with what a walk begins with. Both are kept between walks. */
export const WALK_FOV = 80;
export const walkFov = signal(WALK_FOV);
export const walkSpeed = signal(4);
/** Steering of the on-screen stick (touch), -1..1 each: forward is up, strafe is right. Read every frame. */
export const walkStick = { forward: 0, strafe: 0 };
