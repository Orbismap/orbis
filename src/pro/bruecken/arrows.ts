// The strokes of the lane arrows, as the icons of the map have them (`render/roadicons.ts`, which Orbis Pro may not import): the same arrows
// on the map and in 3D. `ext/arrows.both.test.ts` keeps the two alike.
type XY = [number, number];

/** one stroke of an arrow, in pixels of the 64 × 64 icon (y down): from `from` to where its head starts, curved through `ctrl` */
export interface ArrowStroke { from: XY; to: XY; ctrl?: XY }
/** the stroke's width and its head (px): the head reaches HEAD_AHEAD beyond the stroke's end, HEAD_BACK behind it, HEAD_HALF to each side */
export const STROKE_W = 7, HEAD_AHEAD = 14, HEAD_BACK = 7, HEAD_HALF = 13;
/** a metre of the road is this many pixels of the icon (the 64 px stand for 3.2 m) */
export const ICON_PX_PER_M = 20;

/** The strokes of the arrow of a key (shared by the icons of the map and the arrows Orbis Pro paints in 3D). */
export function arrowStrokes(key: string): ArrowStroke[] {
  const straight = key.includes('s');
  const branches = [...key].filter((k) => k !== 's');
  const x0 = 32;
  if (straight) {
    return [{ from: [x0, 62], to: [x0, 22] }, ...branches.map((b): ArrowStroke => {
      const d = b === 'l' ? -1 : 1;
      return { from: [x0, 46], to: [x0 + d * 15, 32], ctrl: [x0, 36] };
    })];
  }
  if (branches.length === 1) {
    const d = branches[0] === 'l' ? -1 : 1;
    return [{ from: [x0 - d * 4, 62], to: [x0 + d * 14, 26], ctrl: [x0 - d * 4, 34] }];
  }
  // left + right without straight: a fork
  return [{ from: [x0, 62], to: [x0, 44] }, { from: [x0, 48], to: [x0 - 15, 28], ctrl: [x0, 36] }, { from: [x0, 48], to: [x0 + 15, 28], ctrl: [x0, 36] }];
}
