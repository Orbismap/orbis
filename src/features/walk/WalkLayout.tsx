import { useEffect, useRef, useState } from 'preact/hooks';
import { OrbisSwitcher } from '../../ui/hud/OrbisHud';
import { walkStick } from '../../state/walk';
import { Attribution } from '../attribution/Attribution';
import { look, stopWalk } from './controller';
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

/** The HUD while walking, in place of the Karten HUD: Mini-Hub on top left (CLAUDE.md), one hint, the way out. */
export function WalkLayout() {
  const [locked, setLocked] = useState(false);
  return (
    <div class="walk">
      <LookSurface onLock={setLocked} />
      <OrbisSwitcher project="map" />
      <button type="button" class="walk-exit" onClick={stopWalk}>Beenden</button>
      <p class="walk-hint">
        <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> gehen · <kbd>Shift</kbd> rennen ·{' '}
        {locked ? <><kbd>Esc</kbd> Maus lösen</> : <>Klick: mit der Maus umsehen · <kbd>Esc</kbd> beenden</>}
      </p>
      <Stick />
      <div class="walk-attr"><Attribution /></div>
    </div>
  );
}
