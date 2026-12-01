// Orbis Navigation: the trip from "Wohin?" to arrival. Phases, route, position, progress, voice and the checks that run while driving
// (off route, announcements, cameras ahead, speed limit). The map and the HUD only read this; the maths lives in features/navigation.
import { batch, computed, effect, signal } from '@preact/signals';
import { getJSON, setJSON } from '../core/storage';
import { camerasAlong, type RouteCamera } from '../features/routes/cameras';
import type { RouteMode } from '../features/routes/osrm';
import { announceAt, bucketFor, nextVoiceMode, phrase, silence, speak, type VoiceMode } from '../features/navigation/voice';
import { headingAt, pointAt, progressAt, snap, type Progress } from '../features/navigation/guide';
import { fetchNavRoutes, type NavRoute } from '../features/navigation/route';
import { limitAt } from '../features/navigation/speedlimit';
import { keepAwake } from '../features/navigation/wakelock';
import { isNight } from '../features/navigation/sun';
import { orteView } from './hud';
import { routeChoice, routeMode, routeView, stops, type Stop } from './routes';
import { mapEngine } from './ui';

export type NavPhase = 'idle' | 'search' | 'preview' | 'driving' | 'arrived';
/** The app was opened as "Navigation" (switcher, `?mode=navi`): the navigation HUD is the whole app, "Beenden" returns to "Wohin?". */
export const naviApp = () => typeof document !== 'undefined' && document.documentElement.dataset.app === 'navi';

export const navPhase = signal<NavPhase>(naviApp() ? 'search' : 'idle');
/** The navigation HUD replaces the Karten HUD while the app is Navigation or a trip is under way. */
export const naviActive = computed(() => navPhase.value !== 'idle');

const isMode = (v: unknown): v is RouteMode => v === 'car' || v === 'bike' || v === 'foot';
export const navTravel = signal<RouteMode>(getJSON('nav-mode', 1, (v): RouteMode | undefined => (isMode(v) ? v : undefined), 'car'));
effect(() => void setJSON('nav-mode', 1, navTravel.value));

/** Where from: null = the own position. */
export const navOrigin = signal<Stop | null>(null);
export const navDest = signal<Stop | null>(null);
export const navVia = signal<Stop[]>([]);

export type NavRoutes = { status: 'idle' } | { status: 'loading' } | { status: 'error'; message: string } | { status: 'ok'; routes: NavRoute[] };
export const navRoutes = signal<NavRoutes>({ status: 'idle' });
export const navChoice = signal(0);
export const navRoute = computed<NavRoute | null>(() => {
  const r = navRoutes.value;
  return r.status === 'ok' ? (r.routes[Math.min(navChoice.value, r.routes.length - 1)] ?? null) : null;
});

// ---- the vehicle ----
export interface NavPos { lng: number; lat: number; heading: number; /** m/s */ speed: number }
export const navPos = signal<NavPos | null>(null);
/** Meters driven along the route line. */
export const navAlong = signal(0);
export const navOffRoute = signal(false);
export const navProgress = computed<Progress | null>(() => {
  const r = navRoute.value;
  return r && navPhase.value === 'driving' ? progressAt(r, navAlong.value) : null;
});
/** The camera follows the vehicle (a drag of the map lets go, the compass button takes it back). */
export const navFollow = signal(true);
export const navSimulating = signal(false);
export const navSimFactor = signal(1);
export const navLimit = signal<number | undefined>(undefined);

// ---- options ----
const isVoice = (v: unknown): v is VoiceMode => v === 'on' || v === 'alerts' || v === 'off';
export const navVoice = signal<VoiceMode>(getJSON('nav-voice', 1, (v): VoiceMode | undefined => (isVoice(v) ? v : undefined), 'on'));
effect(() => void setJSON('nav-voice', 1, navVoice.value));
export const cycleVoice = () => (navVoice.value = nextVoiceMode(navVoice.peek()));

export type NavTheme = 'auto' | 'day' | 'night';
export const navTheme = signal<NavTheme>(getJSON('nav-theme', 1, (v): NavTheme | undefined => (v === 'auto' || v === 'day' || v === 'night' ? v : undefined), 'auto'));
effect(() => void setJSON('nav-theme', 1, navTheme.value));
const clock = signal(Date.now());
setInterval(() => (clock.value = Date.now()), 60_000);
/** The map and the bars are dark: chosen so, or the sun is down at the position (or the map center before a position exists). */
export const navNight = computed(() => {
  const t = navTheme.value;
  if (t !== 'auto') return t === 'night';
  const p = navPos.value ?? navDest.value ?? { lng: 10, lat: 51 };
  return isNight(clock.value, p.lat, p.lng);
});

/** A short message over the map ("Route wird neu berechnet"). */
export const navNotice = signal<{ text: string; kind: 'info' | 'warn' } | null>(null);
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
export function notice(text: string, kind: 'info' | 'warn' = 'info', ms = 4000): void {
  navNotice.value = { text, kind };
  clearTimeout(noticeTimer);
  if (ms) noticeTimer = setTimeout(() => (navNotice.value = null), ms);
}

// ---- cameras ahead ----
/** Speed camera warnings are off unless the driver switches them on (menu under "Wegbeschreibung"). */
export const navBlitzer = signal<boolean>(getJSON('nav-blitzer', 1, (v): boolean | undefined => (typeof v === 'boolean' ? v : undefined), false));
effect(() => void setJSON('nav-blitzer', 1, navBlitzer.value));
export const navCameras = signal<RouteCamera[]>([]);
/** The next camera on the route within 800 m ahead, with the distance. */
export const navAlert = computed(() => {
  const r = navRoute.value;
  if (!r || navPhase.value !== 'driving' || r.mode !== 'car') return null;
  const along = navAlong.value;
  let best: { cam: RouteCamera; dist: number } | null = null;
  for (const cam of navCameras.value) {
    const s = snap(r, [cam.lng, cam.lat]);
    const dist = s.along - along;
    if (dist > -10 && dist < 800 && (!best || dist < best.dist)) best = { cam, dist: Math.max(0, dist) };
  }
  return best;
});

// ---- planning ----
let planCtl: AbortController | undefined;
function planFrom(origin: { lng: number; lat: number }, auto: boolean): Promise<void> {
  const dest = navDest.peek();
  if (!dest) return Promise.resolve();
  planCtl?.abort();
  const ctl = (planCtl = new AbortController());
  if (!auto) navRoutes.value = { status: 'loading' };
  return fetchNavRoutes(navTravel.peek(), [origin, ...navVia.peek(), dest], ctl.signal).then(
    (routes) => {
      batch(() => {
        navChoice.value = 0;
        navRoutes.value = { status: 'ok', routes };
        navAlong.value = 0;
        navOffRoute.value = false;
      });
    },
    (err: unknown) => {
      if ((err as Error)?.name === 'AbortError') return;
      navRoutes.value = { status: 'error', message: (err as Error)?.message || 'Routenberechnung fehlgeschlagen' };
    },
  );
}

/** The route from the chosen start (or the own position) to the destination. Phase "preview" shows it with its alternatives. */
export async function planTrip(): Promise<void> {
  const dest = navDest.peek();
  if (!dest) return;
  batch(() => {
    navPhase.value = 'preview';
    navRoutes.value = { status: 'loading' };
  });
  let from = navOrigin.peek();
  if (!from) {
    try {
      const p = await mapEngine.peek()!.locate();
      from = { id: 'me', title: 'Mein Standort', lng: p.lng, lat: p.lat };
    } catch (e) {
      navRoutes.value = { status: 'error', message: `${(e as Error).message || 'Standort nicht verfügbar'}: wähle einen Start.` };
      return;
    }
  }
  if (navPhase.peek() !== 'preview') return;
  await planFrom(from, false);
}

export function setDestination(p: Stop): void {
  batch(() => {
    navDest.value = p;
    navVia.value = [];
  });
  void planTrip();
}

export function setOrigin(p: Stop | null): void {
  navOrigin.value = p;
  if (navDest.peek()) void planTrip();
}

/** "Navigation starten" in the Karten route planner: its stops and chosen mode become the trip. */
export function startFromPlanner(): void {
  const l = stops.peek();
  if (l.length < 2 || l.some((s) => !s)) return;
  const all = l as Stop[];
  batch(() => {
    // the planner's own line and markers step aside (they draw while its menu is open); "Beenden" opens the menu again
    fromPlanner = true;
    orteView.value = null;
    navTravel.value = routeMode.peek();
    navOrigin.value = all[0]!;
    navVia.value = all.slice(1, -1);
    navDest.value = all[all.length - 1]!;
  });
  void planTrip().then(() => {
    // the planner's choice among the alternatives stays the choice
    const r = navRoutes.peek();
    if (r.status === 'ok') navChoice.value = Math.min(routeChoice.peek(), r.routes.length - 1);
  });
}

// ---- driving ----
/** The trip began in the Karten route planner: ending it returns there. */
let fromPlanner = false;
let offSince = 0;
let reroutes = 0;
let announced = new Set<string>();
let alerted = new Set<string>();
let stopWatch: (() => void) | undefined;
let releaseCamera: (() => void) | undefined;
/** Where the simulated vehicle is when it has been pushed off the route (see `deviate`); null while it follows the line. */
let straying: { lng: number; lat: number } | null = null;

export function beginDrive(simulate: boolean): void {
  const r = navRoute.peek();
  if (!r) return;
  announced = new Set();
  alerted = new Set();
  offSince = 0;
  reroutes = 0;
  batch(() => {
    navPhase.value = 'driving';
    navSimulating.value = simulate;
    navFollow.value = true;
    navAlong.value = 0;
    navOffRoute.value = false;
    navLimit.value = undefined;
    navCameras.value = [];
    const c = r.coords[0]!;
    navPos.value = { lng: c[0], lat: c[1], heading: headingAt(r, 0), speed: 0 };
  });
  releaseCamera = mapEngine.peek()?.holdCamera();
  stopWatch?.();
  stopWatch = simulate ? startSimulation() : startGps();
  void loadCameras(r);
  if (navVoice.peek() === 'on' && r.steps[1]) speak(phrase(r.steps[1], r.steps[1].start, false, progressAt(r, 0).then));
}

async function loadCameras(r: NavRoute): Promise<void> {
  if (r.mode !== 'car' || !navBlitzer.peek()) return;
  try {
    const cams = await camerasAlong(r.coords, new AbortController().signal);
    if (navRoute.peek() === r) navCameras.value = cams;
  } catch {
    /* no warnings; the trip goes on */
  }
}

export function endNavigation(): void {
  stopWatch?.();
  stopWatch = undefined;
  releaseCamera?.();
  releaseCamera = undefined;
  silence();
  planCtl?.abort();
  batch(() => {
    navSimulating.value = false;
    navPos.value = null;
    navAlong.value = 0;
    navCameras.value = [];
    navNotice.value = null;
    navRoutes.value = { status: 'idle' };
    navDest.value = null;
    navVia.value = [];
    navOrigin.value = null;
    // as the app Navigation the way back is "Wohin?"; inside Karten it is the Karten HUD
    navPhase.value = naviApp() ? 'search' : 'idle';
    if (fromPlanner && !naviApp()) {
      orteView.value = 'routes';
      routeView.value = 'plan';
    }
    fromPlanner = false;
  });
}

/** A stop on the way ("Suche" while driving): the route is calculated again from here, through it, to the destination. */
export function addViaStop(s: Stop): void {
  const pos = navPos.peek();
  if (!pos || navPhase.peek() !== 'driving') return;
  navVia.value = [s, ...navVia.peek()];
  void reroute({ lng: pos.lng, lat: pos.lat });
}

/** One position fix, from the GPS or the simulation. */
export function onFix(fix: { lng: number; lat: number; speed?: number; heading?: number }): void {
  const r = navRoute.peek();
  if (!r || navPhase.peek() !== 'driving') return;
  const s = snap(r, [fix.lng, fix.lat], navAlong.peek());
  const off = s.dist > 45;
  const now = Date.now();
  if (off) {
    offSince ||= now;
    batch(() => {
      navOffRoute.value = true;
      navPos.value = { lng: fix.lng, lat: fix.lat, heading: fix.heading ?? navPos.peek()?.heading ?? 0, speed: fix.speed ?? 0 };
    });
    if (now - offSince > 4000 && reroutes < 20) {
      reroutes++;
      offSince = now + 8000; // not again before this one has had its time
      void reroute({ lng: fix.lng, lat: fix.lat });
    }
    return;
  }
  offSince = 0;
  // the position sits on the line; never back along it (GPS jitter), except a jump of more than 100 m (a shortcut)
  const along = s.along < navAlong.peek() && navAlong.peek() - s.along < 100 ? navAlong.peek() : s.along;
  batch(() => {
    navAlong.value = along;
    navOffRoute.value = false;
    navPos.value = { lng: s.point[0], lat: s.point[1], heading: headingAt(r, along), speed: fix.speed ?? navPos.peek()?.speed ?? 0 };
  });
  const p = navProgress.peek();
  if (!p) return;
  announce(p, fix.speed ?? 0);
  if (p.remaining < 25) arrive();
}

function announce(p: Progress, speed: number): void {
  const b = bucketFor(p.toStep, speed);
  if (b >= 0 && navVoice.peek() === 'on') {
    const key = `${p.next}:${b}`;
    if (!announced.has(key)) {
      announced.add(key);
      // the last mark says "now", the ones before it say the distance
      speak(phrase(p.step, p.toStep, b === announceAt(speed).length - 1, p.then));
    }
  }
  const a = navAlert.peek();
  if (a && a.dist < 500 && !alerted.has(a.cam.id)) {
    alerted.add(a.cam.id);
    if (navVoice.peek() !== 'off') speak(`Achtung, ${a.cam.kind === 'mobile' ? 'mobile Kontrolle' : 'Blitzer'} in ${Math.round(a.dist / 50) * 50} Metern${a.cam.speed ? `, erlaubt sind ${a.cam.speed}` : ''}.`);
  }
}

function arrive(): void {
  stopWatch?.();
  stopWatch = undefined;
  releaseCamera?.();
  releaseCamera = undefined;
  batch(() => {
    navPhase.value = 'arrived';
    navSimulating.value = false;
  });
}

async function reroute(from: { lng: number; lat: number }): Promise<void> {
  notice('Route wird neu berechnet', 'info', 0);
  await planFrom(from, true);
  const r = navRoutes.peek();
  if (r.status === 'ok') {
    announced = new Set();
    straying = null;
    notice('Neue Route', 'info', 2500);
    if (navVoice.peek() !== 'off') speak('Route wird neu berechnet.');
    void loadCameras(r.routes[0]!);
  } else notice('Neuberechnung fehlgeschlagen', 'warn');
}

// ---- GPS and simulation ----
function startGps(): () => void {
  if (!navigator.geolocation) {
    notice('Standort wird nicht unterstützt', 'warn', 0);
    return () => {};
  }
  let last: { lng: number; lat: number; t: number } | undefined;
  const id = navigator.geolocation.watchPosition(
    (p) => {
      const { longitude: lng, latitude: lat, speed, heading } = p.coords;
      let v = speed ?? undefined;
      if (v === undefined && last) v = Math.hypot((lng - last.lng) * Math.cos((lat * Math.PI) / 180), lat - last.lat) * 111_320 / Math.max(0.5, (p.timestamp - last.t) / 1000);
      last = { lng, lat, t: p.timestamp };
      onFix({ lng, lat, ...(v !== undefined ? { speed: v } : {}), ...(heading !== null && Number.isFinite(heading) ? { heading } : {}) });
    },
    (e) => notice(e.code === e.PERMISSION_DENIED ? 'Standortzugriff verweigert' : 'Kein GPS-Signal', 'warn', 0),
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 15_000 },
  );
  return () => navigator.geolocation.clearWatch(id);
}

function startSimulation(): () => void {
  straying = null;
  const dt = 0.25;
  const id = setInterval(() => {
    const r = navRoute.peek();
    if (!r || navPhase.peek() !== 'driving') return;
    const prog = navProgress.peek();
    const base = Math.min(25, Math.max(6, r.distance / Math.max(1, r.duration)));
    // slower into a maneuver, as a driver would be
    const v = (prog && prog.toStep < 60 && !prog.step.last ? base * 0.55 : base) * navSimFactor.peek();
    if (straying) {
      onFix({ ...straying, speed: 8 });
      return;
    }
    const along = Math.min(r.cum[r.cum.length - 1]!, navAlong.peek() + v * dt);
    const [lng, lat] = pointAt(r, along);
    onFix({ lng, lat, speed: v, heading: headingAt(r, along) });
  }, dt * 1000);
  return () => clearInterval(id);
}

/** Test and demo hook: pushes the simulated vehicle 120 m beside the route, so the rerouting can be seen. */
export function deviate(): void {
  const r = navRoute.peek();
  const pos = navPos.peek();
  if (!r || !pos || !navSimulating.peek()) return;
  const h = (pos.heading + 90) * (Math.PI / 180);
  straying = { lng: pos.lng + (Math.sin(h) * 120) / (111_320 * Math.cos((pos.lat * Math.PI) / 180)), lat: pos.lat + (Math.cos(h) * 120) / 111_320 };
}

// Switching the warnings on while driving fetches the cameras of the current route; switching them off clears them.
effect(() => {
  const on = navBlitzer.value;
  const r = navRoute.peek();
  if (!on) {
    if (navCameras.peek().length) navCameras.value = [];
  } else if (r && navPhase.peek() === 'driving' && !navCameras.peek().length) void loadCameras(r);
});

// The screen stays on while driving (the position is only tracked with the page in front).
effect(() => keepAwake(navPhase.value === 'driving'));

// ---- speed limit: looked up (and kept) per kilometer of road, asked again only when the vehicle has moved on ----
let limitFor = '';
effect(() => {
  const p = navPos.value;
  const r = navRoute.peek();
  if (!p || navPhase.peek() !== 'driving' || r?.mode !== 'car') {
    if (navLimit.peek() !== undefined) navLimit.value = undefined;
    return;
  }
  const key = `${p.lng.toFixed(4)},${p.lat.toFixed(4)}`; // about 10 m
  if (key === limitFor) return;
  limitFor = key;
  void limitAt(p.lng, p.lat).then((kmh) => limitFor === key && (navLimit.value = kmh));
});
