// The lane arrows of the map (`render/roadicons.ts`) and those Orbis Pro paints in 3D (`pro/bruecken/arrows.ts`) are drawn from the same strokes.
import { describe, expect, it } from 'vitest';
import * as pro from '../pro/bruecken/arrows';
import { MARK_PATTERN as proMarks } from '../pro/bruecken/deck';
import * as base from '../render/roadicons';
import { MARK_PATTERN } from '../render/roadmarks';

describe('lane arrows', () => {
  it('have the same strokes, width and head on the map and in 3D', () => {
    for (const k of base.ARROW_KEYS) expect(pro.arrowStrokes(k)).toEqual(base.arrowStrokes(k));
    for (const c of ['STROKE_W', 'HEAD_AHEAD', 'HEAD_BACK', 'HEAD_HALF', 'ICON_PX_PER_M'] as const) expect(pro[c]).toBe(base[c]);
  });
});

describe('painted lines', () => {
  it('have the same patterns and widths on the map and in 3D', () => { expect(proMarks).toEqual(MARK_PATTERN); });
});
