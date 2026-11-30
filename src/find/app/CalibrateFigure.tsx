// A hand moves the phone along a figure eight and turns it on the way; an arrow runs ahead and shows where to.
import { useEffect, useState } from 'preact/hooks';
import { FPS, FRAMES, onEight, onHand, onPhone, polygon, poseAt, roundedRect, smooth, stretch, type Point } from '../data/eight';

/** The moment shown to who wants no movement. */
const STILL = 29;

const WHOLE = stretch(0, 1, 120);
const BODY = roundedRect(54, 29, 9);
const SCREEN = roundedRect(50, 25, 6);
const SHINE: Point[] = [[8, -25], [30, -25], [8, 25], [-14, 25]];
const LENS = roundedRect(8, 8, 8).map(([x, y]): Point => [x + 39, y - 14]);
/** Slices from the back of the phone to its front; together they give it its thickness. */
const SLICES = [-5, -3, -1, 1, 3, 5];
/** Wrist, palm and the thumb that lies along the lower edge. */
const HAND: Point[] = [
  [-86, 49], [-72, 37], [-50, 26], [-31, 17], [-14, 18], [-2, 25], [16, 26], [32, 23], [41, 27], [37, 35],
  [22, 40], [5, 46], [-12, 53], [-30, 58], [-52, 66], [-74, 80], [-87, 68],
];
/** The thumb's nail. */
const NAIL: Point[] = [[27, 27], [35, 26], [38, 29], [34, 33], [27, 32]];
/** Where the tips of the other fingers look over the upper edge. */
const FINGERS = [-38, -22, -6, 10];
const FINGER = roundedRect(7.5, 8, 7.5);

function useFrame(): number {
  const [frame, setFrame] = useState(STILL);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let start: number | undefined;
    let request = requestAnimationFrame(function step(time) {
      start ??= time;
      setFrame((((time - start) / 1000) * FPS) % FRAMES);
      request = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(request);
  }, []);
  return frame;
}

export function CalibrateFigure() {
  const pose = poseAt(useFrame());
  const phone = onPhone(pose);
  const hand = onHand(pose);
  const face = (points: Point[], z: number) => polygon(points.map(([x, y]) => phone([x, y, z])));
  const screen = pose.pitch < 90;
  let arrow = null;
  if (pose.arrow) {
    const [tail, head] = pose.arrow;
    const [tip, before] = [onEight(head), onEight(head - 0.008)];
    const direction = (Math.atan2(tip[1] - before[1], tip[0] - before[0]) * 180) / Math.PI;
    arrow = (
      <>
        <path class="find-eight-run" d={stretch(tail, head)} />
        <path d="M8 0-3-6V6Z" fill="var(--limb)" transform={`translate(${tip[0]} ${tip[1]}) rotate(${direction})`} />
      </>
    );
  }

  return (
    <svg class="find-eight" viewBox="-110 -108 220 204" aria-hidden="true">
      {FINGERS.map((x) => <path key={x} class="find-eight-finger" d={face(FINGER.map(([dx, dy]): Point => [x + dx, dy - 28]), -3)} />)}
      {/* painted from the far side to the near one */}
      {(screen ? SLICES : [...SLICES].reverse()).map((z) => (
        <g key={z}>
          <path class={z === 5 ? 'find-eight-front' : z === -5 ? 'find-eight-back' : 'find-eight-side'} d={face(BODY, z)} />
          {z === 5 && screen && (
            <>
              <path class="find-eight-screen" d={face(SCREEN, z)} />
              <path class="find-eight-shine" d={face(SHINE, z)} />
            </>
          )}
          {z === -5 && !screen && <path class="find-eight-screen" d={face(LENS, z)} />}
        </g>
      ))}
      <path class="find-eight-path" d={WHOLE} />
      <circle r="3.5" fill="var(--limb)" />
      {arrow}
      <path d={smooth(HAND.map(hand))} fill="var(--limb)" />
      {screen && <path class="find-eight-nail" d={smooth(NAIL.map(hand))} />}
    </svg>
  );
}
