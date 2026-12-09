import { useEffect, useRef, useState } from 'preact/hooks';
import { OrbisSwitcher } from '../../ui/hud/OrbisHud';
import { walkFlying, walkFov, walkSpeed, walkStick } from '../../state/walk';
import { Attribution } from '../attribution/Attribution';
import { look, press, release, scrollSpeed, stepFov, stopWalk } from './controller';
import './walk.css';

/** Degrees per pixel. */
const MOUSE_SENSE = 0.12;
const DRAG_SENSE = 0.25;
const STICK_R = 44;

/**
 * Lies over the whole map and takes every pointer, so the map neither pans nor opens places. A mouse click captures the
 * pointer (look around like in a game, Esc lets go); a finger or pen drags the view.
 */
function LookSurface({ onLock }: { onLock: (locked: boolean) => void }) {
  const surface = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | undefined>(undefined);
  useEffect(() => {
    const onMouse = (e: MouseEvent) => {
      if (document.pointerLockElement === surface.current) look(e.movementX * MOUSE_SENSE, -e.movementY * MOUSE_SENSE);
    };
    const onChange = () => onLock(document.pointerLockElement === surface.current);
    document.addEventListener('mousemove', onMouse);
    document.addEventListener('pointerlockchange', onChange);
    return () => {
      document.removeEventListener('mousemove', onMouse);
      document.removeEventListener('pointerlockchange', onChange);
    };
  }, []);
  const end = (e: PointerEvent) => {
    if (drag.current?.id === e.pointerId) drag.current = undefined;
  };
  return (
    <div
      ref={surface}
      class="walk-look"
      aria-hidden="true"
      onPointerDown={(e) => {
        // a captured mouse has nothing to drag, and the browser refuses a second capture
        if (document.pointerLockElement) return;
        drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        // some browsers refuse right after Esc: dragging still works then
        if (e.pointerType === 'mouse') void Promise.resolve(surface.current?.requestPointerLock?.()).catch(() => {});
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId || document.pointerLockElement) return;
        look((e.clientX - d.x) * DRAG_SENSE, -(e.clientY - d.y) * DRAG_SENSE);
        d.x = e.clientX;
        d.y = e.clientY;
      }}
      onPointerUp={end}
      onPointerCancel={end}
    />
  );
}

/** On-screen stick for touch: the thumb pushes the dot, the player walks that way (up = forward). */
function Stick() {
  const dot = useRef<HTMLDivElement>(null);
  const id = useRef<number | undefined>(undefined);
  const set = (e: PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    let x = e.clientX - (r.left + r.width / 2);
    let y = e.clientY - (r.top + r.height / 2);
    const l = Math.hypot(x, y);
    if (l > STICK_R) {
      x = (x / l) * STICK_R;
      y = (y / l) * STICK_R;
    }
    walkStick.strafe = x / STICK_R;
    walkStick.forward = -y / STICK_R;
    if (dot.current) dot.current.style.transform = `translate(${x}px, ${y}px)`;
  };
  const end = (e: PointerEvent) => {
    if (e.pointerId !== id.current) return;
    id.current = undefined;
    walkStick.strafe = walkStick.forward = 0;
    if (dot.current) dot.current.style.transform = '';
  };
  return (
    <div
      class="walk-stick"
      aria-hidden="true"
      onPointerDown={(e) => {
        if (id.current !== undefined) return;
        id.current = e.pointerId;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        set(e);
      }}
      onPointerMove={(e) => e.pointerId === id.current && set(e)}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <div class="walk-stick-dot" ref={dot} />
    </div>
  );
}

/** On-screen button for touch that works like holding a key: tap twice on up to fly. */
function Key({ code, label, glyph }: { code: string; label: string; glyph: string }) {
  const up = () => release(code);
  return (
    <button
      type="button"
      class="walk-key"
      aria-label={label}
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        press(code);
      }}
      onPointerUp={up}
      onPointerCancel={up}
      onContextMenu={(e) => e.preventDefault()}
    >
      {glyph}
    </button>
  );
}

/** The HUD while walking, in place of the Karten HUD: Mini-Hub on top left (CLAUDE.md), one hint, the way out. */
export function WalkLayout() {
  const [locked, setLocked] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current!;
    // not passive: a pinch on a trackpad would otherwise zoom the page
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      // with Shift held, browsers turn the wheel sideways
      scrollSpeed(e.deltaY || e.deltaX, e.deltaMode === 1);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  const speed = walkSpeed.value;
  return (
    <div class="walk" ref={root}>
      <LookSurface onLock={setLocked} />
      <OrbisSwitcher project="map" />
      <button type="button" class="walk-exit" onClick={stopWalk}>Beenden</button>
      <div class="walk-view">
        <div class="walk-fov" role="group" aria-label="Sichtfeld">
          <button type="button" aria-label="Sichtfeld enger" onClick={() => stepFov(-1)}>−</button>
          <span>Sichtfeld {Math.round(walkFov.value)}°</span>
          <button type="button" aria-label="Sichtfeld weiter" onClick={() => stepFov(1)}>+</button>
        </div>
        {Math.abs(speed - 1) > 0.05 && <span class="walk-speed">Tempo {speed.toLocaleString('de-DE', { maximumFractionDigits: 1 })}×</span>}
      </div>
      <p class="walk-hint">
        <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd>{' '}
        {walkFlying.value ? (
          <>fliegen (<kbd>W</kbd> 2× schnell) · <kbd>Leertaste</kbd> hoch · <kbd>Shift</kbd> runter · <kbd>Leertaste</kbd> 2× loslassen</>
        ) : (
          <>gehen · <kbd>Shift</kbd> rennen · <kbd>Leertaste</kbd> springen, 2× fliegen</>
        )}{' '}
        · <kbd>Mausrad</kbd> Tempo ·{' '}
        {locked ? <><kbd>Esc</kbd> Maus lösen</> : <>Klick: mit der Maus umsehen · <kbd>Esc</kbd> beenden</>}
      </p>
      <Stick />
      <div class="walk-keys">
        <Key code="Space" label={walkFlying.value ? 'Höher' : 'Springen, zweimal tippen zum Fliegen'} glyph="▲" />
        {walkFlying.value && <Key code="ShiftLeft" label="Tiefer" glyph="▼" />}
      </div>
      <div class="walk-attr"><Attribution /></div>
    </div>
  );
}
