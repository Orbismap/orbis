// The lane arrows of the map (`render/roadicons.ts`) and those Orbis Pro paints in 3D (`pro/bruecken/arrows.ts`) are drawn from the same strokes.
import { describe, expect, it } from 'vitest';
import * as pro from '../pro/bruecken/arrows';
import * as base from '../render/roadicons';

describe('lane arrows', () => {
  it('have the same strokes, width and head on the map and in 3D', () => {
    for (const k of base.ARROW_KEYS) expect(pro.arrowStrokes(k)).toEqual(base.arrowStrokes(k));
    for (const c of ['STROKE_W', 'HEAD_AHEAD', 'HEAD_BACK', 'HEAD_HALF', 'ICON_PX_PER_M'] as const) expect(pro[c]).toBe(base[c]);
  });
});
