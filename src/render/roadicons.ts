// Lane arrows painted on the road (white, drawn with canvas 2D, 64 × 64 px for pixelRatio 2). Keys: the directions of a
// lane in the order l, s, r: 's' straight, 'l' left, 'r' right, 'ls', 'sr', 'lr', 'lsr'. All point up (north) and are
// rotated by the layer to the lane heading.
import type { Map as MlMap } from 'maplibre-gl';

export const ARROW_KEYS = ['s', 'l', 'r', 'ls', 'sr', 'lr', 'lsr'] as const;
export const arrowId = (key: string) => `rm-arrow-${key}`;
const SIZE = 64;

type Ctx = CanvasRenderingContext2D;
type XY = [number, number];

// Orbis Pro paints the same arrows in 3D from its own copy of these strokes (`pro/bruecken/arrows.ts`; `ext/arrows.both.test.ts` keeps them alike).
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

function head(g: Ctx, x: number, y: number, angle: number) {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.beginPath();
  g.moveTo(0, -HEAD_AHEAD);
  g.lineTo(HEAD_HALF, HEAD_BACK);
  g.lineTo(-HEAD_HALF, HEAD_BACK);
  g.closePath();
  g.fill();
  g.restore();
}

export function drawArrow(key: string): ImageData {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const g = c.getContext('2d')!;
  g.fillStyle = g.strokeStyle = '#ffffff';
  g.lineWidth = STROKE_W;
  g.lineCap = 'butt';
  g.lineJoin = 'miter';
  for (const { from, to, ctrl } of arrowStrokes(key)) {
    g.beginPath();
    g.moveTo(...from);
    if (ctrl) g.quadraticCurveTo(ctrl[0], ctrl[1], to[0], to[1]);
    else g.lineTo(...to);
    g.stroke();
    const [cx, cy] = ctrl ?? from;
    head(g, to[0], to[1], Math.atan2(to[0] - cx, -(to[1] - cy)));
  }
  return g.getImageData(0, 0, SIZE, SIZE);
}

export function addArrowIcons(ml: MlMap) {
  for (const k of ARROW_KEYS) if (!ml.hasImage(arrowId(k))) ml.addImage(arrowId(k), drawArrow(k), { pixelRatio: 2 });
}
