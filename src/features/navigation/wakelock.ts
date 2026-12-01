// Keeps the screen on while driving (Screen Wake Lock API). A browser can't track the position with the screen off, so without
// this the trip stops after the device's auto-lock. The browser drops the lock when the page is hidden; it is asked for again
// when the page is visible. `keepAwake(true)` starts, `keepAwake(false)` lets go.
import { signal } from '@preact/signals';

type Sentinel = { release(): Promise<void>; addEventListener(type: 'release', fn: () => void): void };
type WakeLockApi = { request(type: 'screen'): Promise<Sentinel> };

/** 'unsupported' / 'denied' = the screen may turn off; the HUD can say so. */
export type WakeState = 'off' | 'on' | 'unsupported' | 'denied';
export const wakeState = signal<WakeState>('off');

let wanted = false;
let sentinel: Sentinel | null = null;
let requesting = false;

const api = (): WakeLockApi | undefined => (typeof navigator === 'undefined' ? undefined : (navigator as { wakeLock?: WakeLockApi }).wakeLock);

async function acquire(): Promise<void> {
  if (!wanted || sentinel || requesting) return;
  const wl = api();
  if (!wl) {
    wakeState.value = 'unsupported';
    return;
  }
  requesting = true;
  try {
    const s = await wl.request('screen');
    if (!wanted) return void s.release().catch(() => {}); // stopped while the request was under way
    sentinel = s;
    s.addEventListener('release', () => {
      if (sentinel === s) sentinel = null;
      if (wanted) wakeState.value = 'denied'; // until the page is visible again and the lock is re-requested
    });
    wakeState.value = 'on';
  } catch {
    wakeState.value = 'denied'; // low battery, power saving, or not allowed
  } finally {
    requesting = false;
  }
}

function onVisible(): void {
  if (document.visibilityState === 'visible') void acquire();
}

export function keepAwake(on: boolean): void {
  if (on === wanted) return;
  wanted = on;
  if (on) {
    document.addEventListener('visibilitychange', onVisible);
    void acquire();
  } else {
    document.removeEventListener('visibilitychange', onVisible);
    const s = sentinel;
    sentinel = null;
    wakeState.value = 'off';
    void s?.release().catch(() => {});
  }
}
