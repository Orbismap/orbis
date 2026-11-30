// The calibration movement as a picture: where a hand with a phone is on the figure eight at a moment, and how it is turned.
// Drawing units; x to the right, y down, z towards the viewer. The middle of the eight is 0/0. The phone's own points are
// given with its long side along x and the screen towards z.
//
// The movement is the one Google Maps shows, read off key frames of its animation: the phone first rolls from upright to
// across without leaving the middle, then goes round the upper loop while it tips over onto its back, and rolls and tips
// back on the way round the lower one.
export type Point = readonly [number, number];
export type Point3 = readonly [number, number, number];

export const FPS = 30;
/** Length of one round in key frame numbers. */
export const FRAMES = 156;

/** Half length and half height of the eight, and how steeply it climbs to the upper right. */
const LONG = 82;
const HIGH = 22.7;
const SLOPE = (-44 * Math.PI) / 180;
/** Distance of the eye: nearer parts look larger. */
const EYE = 340;
/** Size of the hand and the phone against the eight. */
const SIZE = 0.53;

/** Key frames: [frame, value]. */
type Track = readonly (readonly [number, number])[];

/** How far the hand has come round the eight (0 to 1). */
const WALK: Track = [[0, 0], [33, 0], [45, 0.045], [55, 0.115], [64, 0.205], [70, 0.29], [76, 0.4], [79, 0.47], [85, 0.555], [91, 0.645], [97, 0.735], [103, 0.8], [109, 0.855], [115, 0.91], [122, 0.95], [134, 0.975], [150, 1], [156, 1]];
/** Roll of the phone in the plane of the picture; -90 is upright. */
const ROLL: Track = [[0, -90], [14, -90], [18, -76], [21, -55], [25, -28], [29, -17], [41, -13], [49, -8], [55, -12], [58, -27], [61, -58], [64, -92], [67, -140], [70, -192], [73, -227], [76, -247], [85, -250], [91, -240], [94, -221], [97, -200], [100, -178], [103, -155], [106, -125], [109, -102], [112, -80], [115, -57], [118, -39], [122, -23], [128, -16], [136, -17], [143, -55], [150, -90], [156, -90]];
/** Tipping about the phone's long side; beyond 90 its back shows. */
const PITCH: Track = [[0, 0], [41, 0], [45, 45], [49, 64], [52, 72], [58, 86], [61, 108], [67, 123], [85, 125], [88, 112], [94, 90], [100, 72], [103, 56], [106, 40], [109, 24], [114, 0], [156, 0]];
/** Roll of the hand, which turns in the wrist and so not quite as the phone does. */
const HAND_ROLL: Track = [[0, -83], [14, -83], [21, -54], [25, -25], [29, -12], [37, -6], [45, 0], [55, 6], [61, -28], [64, -68], [67, -116], [70, -165], [73, -196], [76, -215], [85, -214], [91, -205], [97, -188], [100, -163], [103, -138], [106, -111], [109, -92], [112, -68], [115, -47], [118, -30], [122, -19], [128, -17], [136, -18], [150, -83], [156, -83]];
/** Both ends of the arrow that runs ahead. */
const HEAD: Track = [[0, 0], [10, 0], [29, 0.27], [49, 0.5], [73, 0.73], [100, 1], [156, 1]];
const TAIL: Track = [[0, 0], [58, 0], [76, 0.23], [91, 0.5], [109, 0.78], [124, 1], [156, 1]];

/** The value at a frame: a smooth curve through the key frames that never swings past them. */
function along(track: Track, frame: number): number {
  const next = Math.max(1, track.findIndex(([f]) => f >= frame));
  const slope = (i: number) => (i < 1 || i >= track.length ? 0 : (track[i]![1] - track[i - 1]![1]) / (track[i]![0] - track[i - 1]![0]));
  /** At a key frame: nothing where the direction changes, else between the slopes on both sides. */
  const tangent = (i: number) => {
    const [a, b] = [slope(i), slope(i + 1)];
    return a * b > 0 ? (2 * a * b) / (a + b) : 0;
  };
  const [[f0, v0], [f1, v1]] = [track[next - 1]!, track[next]!];
  const width = f1 - f0;
  const t = (frame - f0) / width;
  return (
    v0 * (1 + 2 * t) * (1 - t) ** 2 + tangent(next - 1) * width * t * (1 - t) ** 2 +
    v1 * t * t * (3 - 2 * t) + tangent(next) * width * t * t * (t - 1)
  );
}

/** A point of the eight; `u` goes once around it from 0 to 1, starting in the middle towards the upper right. */
export function onEight(u: number): Point {
  const lengthwise = LONG * Math.sin(2 * Math.PI * u);
  const across = HIGH * Math.sin(4 * Math.PI * u);
  return [lengthwise * Math.cos(SLOPE) - across * Math.sin(SLOPE), lengthwise * Math.sin(SLOPE) + across * Math.cos(SLOPE)];
}

export interface Pose { at: Point; roll: number; pitch: number; hand: number; /** Ends of the arrow on the eight; null: none. */ arrow: Point | null }

export function poseAt(frame: number): Pose {
  const [tail, head] = [along(TAIL, frame), along(HEAD, frame)];
  return {
    at: onEight(along(WALK, frame)),
    roll: along(ROLL, frame),
    pitch: along(PITCH, frame),
    hand: along(HAND_ROLL, frame),
    arrow: head - tail > 0.01 ? [tail, head] : null,
  };
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Tips a point about the x axis, rolls it in the plane of the picture and moves it to `at`. */
function turned(at: Point, roll: number, pitch: number): (p: Point3) => Point {
  const [sp, cp, sr, cr] = [Math.sin(radians(pitch)), Math.cos(radians(pitch)), Math.sin(radians(roll)), Math.cos(radians(roll))];
  return ([x, y, z]) => {
    const y1 = y * cp - z * sp;
    const z1 = y * sp + z * cp;
    const scale = (SIZE * EYE) / (EYE - z1 * SIZE);
    return [at[0] + (x * cr - y1 * sr) * scale, at[1] + (x * sr + y1 * cr) * scale];
  };
}

/** Places the phone's points into the picture. */
export const onPhone = ({ at, roll, pitch }: Pose) => turned(at, roll, pitch);

/** Places the hand's points: it lies flat towards the viewer and moves in over the phone as that tips. */
export function onHand({ at, hand, pitch }: Pose): (p: Point) => Point {
  const place = turned(at, hand, 0);
  return ([x, y]) => place([x, y - pitch * 0.23, 0]);
}

const at = ([x, y]: Point) => `${x.toFixed(1)} ${y.toFixed(1)}`;

const line = (points: Point[]) => `M${points.map(at).join('L')}`;

export const polygon = (points: Point[]) => `${line(points)}Z`;

/** A closed round outline through all the points (Catmull-Rom as Bézier curves). */
export function smooth(points: Point[]): string {
  const p = (i: number) => points[(i + points.length) % points.length]!;
  const curves = points.map((_, i) => {
    const [a, b, c, d] = [p(i - 1), p(i), p(i + 1), p(i + 2)];
    const out: Point = [b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6];
    const into: Point = [c[0] - (d[0] - b[0]) / 6, c[1] - (d[1] - b[1]) / 6];
    return `C${at(out)} ${at(into)} ${at(c)}`;
  });
  return `M${at(p(0))}${curves.join('')}Z`;
}

/** An open line along the eight. */
export function stretch(from: number, to: number, steps = 48): string {
  return line(Array.from({ length: steps + 1 }, (_, i) => onEight(from + ((to - from) * i) / steps)));
}

/** A rectangle with round corners around the phone's middle, as points. */
export function roundedRect(halfWidth: number, halfHeight: number, radius: number): Point[] {
  const corners: [number, number][] = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  return corners.flatMap(([sx, sy], quarter) =>
    Array.from({ length: 7 }, (_, i): Point => {
      const angle = ((quarter + i / 6) * Math.PI) / 2;
      return [sx * (halfWidth - radius) + radius * Math.cos(angle), sy * (halfHeight - radius) + radius * Math.sin(angle)];
    }),
  );
}
