// What a flight of steps is drawn from. Going up: treads between two solid side panels, each tread with a nosing in an edge colour, a dark
// handrail on the panels. Going down (or without a known slope): a framed opening in the floor with treads that darken towards the bottom and
// chevrons that point down. Pure, local metres.
import type { XY } from '../../render/roadgeom';
import {
  CHEVRON_EVERY_M, FLOOR_M, NOSE_M, PANEL_BELOW_M, PANEL_ESCALATOR_M, PANEL_STAIR_M, RAIL_CAP_M, SIDE_ESCALATOR_M, SIDE_STAIR_M,
  WELL_PARAPET_M, WELL_TOP_M, WELL_TREAD_EVERY_M, WELL_TREAD_M,
} from './measures';
import { heightAlong, path, type Flight, type FlightShape } from './stairs';

export type StairTint = 'step' | 'stringer' | 'nose' | 'escalator' | 'comb' | 'balustrade' | 'rail' | 'well' | 'parapet' | 'cap' | 'chevron' | 'flat'
  | 'down0' | 'down1' | 'down2' | 'down3';
export interface Block { ring: XY[]; tint: StairTint; base: number; height: number }
/** a smooth handrail: its line and the height of every point (drawn instead of the cap blocks where the map has terrain) */
export interface Handrail { line: XY[]; z: number[] }

/** A flight seen from its foot; `foot` is the height of the floor it starts on. */
export function upFlight(f: Flight, shape: FlightShape, foot: number): { blocks: Block[]; handrails: Handrail[] } {
  const p = path(f.line, f.width);
  const half = f.width / 2, riser = f.rise / f.steps;
  const side = Math.min(f.escalator ? SIDE_ESCALATOR_M : SIDE_STAIR_M, f.width / 4);
  const railed = f.handrail || f.escalator;
  // upper edge of a side panel above its tread; without a handrail only a low edge
  const above = f.escalator ? PANEL_ESCALATOR_M : railed ? PANEL_STAIR_M : NOSE_M * 2;
  const blocks: Block[] = [];
  const add = (from: number, to: number, a: number, b: number, tint: StairTint, base: number, height: number) =>
    blocks.push({ ring: p.strip(from, to, a, b), tint, base: foot + base, height: foot + height });
  for (const t of shape.treads) {
    const inner = half - side;
    add(t.from, t.to, inner, -inner, f.escalator ? 'escalator' : 'step', t.base, t.top);
    // the front edge: a little proud of the tread, so that it never flickers with it
    add(t.from - 0.012, Math.min(t.to, t.from + NOSE_M), inner, -inner, f.escalator ? 'comb' : 'nose', Math.max(0, t.top - 0.05), t.top + 0.012);
    for (const s of [1, -1]) {
      add(t.from, t.to, s * half, s * inner, f.escalator ? 'balustrade' : 'stringer', Math.max(0, t.top - PANEL_BELOW_M), t.top + above);
      if (railed) add(t.from, t.to, s * (half + 0.01), s * (inner - 0.01), 'rail', t.top + above, t.top + above + RAIL_CAP_M);
    }
  }
  if (!railed) return { blocks, handrails: [] };
  const knots = [...new Set([...shape.profile.map(([s]) => s), ...p.samples(0, p.length)])].sort((a, b) => a - b);
  // clear of the stepped panels also where a tread begins, a riser above the nosing line
  const lift = above + riser + RAIL_CAP_M / 2;
  return {
    blocks,
    handrails: [1, -1].map((s) => ({ line: knots.map((k) => p.point(k, s * (half - side / 2))), z: knots.map((k) => foot + heightAlong(shape.profile, k) + lift) })),
  };
}

/** a chevron across `width`, its tip towards the start of the way */
function chevron(p: ReturnType<typeof path>, at: number, width: number): XY[] {
  const a = Math.min(0.55, width * 0.28);
  const ring = [p.point(at - 0.3, 0), p.point(at + 0.1, a), p.point(at + 0.3, a), p.point(at - 0.04, 0), p.point(at + 0.3, -a), p.point(at + 0.1, -a)];
  return [...ring, ring[0]!];
}

/**
 * The opening of a flight that leads down from the floor at `base`; the way runs uphill, so it is entered at its end: open there, a parapet
 * along both sides and across the deep end.
 */
export function stairwell(way: readonly XY[], width: number, base: number): { blocks: Block[]; middle: XY } {
  const p = path(way, width);
  const half = width / 2, side = Math.min(SIDE_STAIR_M, width / 4), inner = half - side;
  const blocks: Block[] = [];
  const add = (ring: XY[], tint: StairTint, from: number, to: number) => blocks.push({ ring, tint, base: base + from, height: base + to });
  add(p.strip(0, p.length, inner, -inner), 'well', FLOOR_M, WELL_TOP_M);
  const count = Math.max(1, Math.round(p.length / WELL_TREAD_EVERY_M)), step = p.length / count;
  for (let i = 0; i < count; i++) {
    const shade = `down${Math.min(3, Math.floor((i * 4) / count))}` as StairTint;
    add(p.strip(i * step + step - Math.min(WELL_TREAD_M, step * 0.75), (i + 1) * step, inner, -inner), shade, WELL_TOP_M, WELL_TOP_M + 0.015);
  }
  for (const s of [1, -1]) {
    add(p.strip(0, p.length, s * half, s * inner), 'parapet', FLOOR_M, WELL_PARAPET_M);
    add(p.strip(0, p.length, s * (half + 0.01), s * (inner - 0.01)), 'cap', WELL_PARAPET_M, WELL_PARAPET_M + RAIL_CAP_M);
  }
  const end = Math.min(side, p.length / 4);
  add(p.strip(0, end, inner, -inner), 'parapet', FLOOR_M, WELL_PARAPET_M);
  add(p.strip(-0.01, end + 0.01, inner, -inner), 'cap', WELL_PARAPET_M, WELL_PARAPET_M + RAIL_CAP_M);
  if (p.length > 1) {
    const arrows = Math.max(1, Math.min(3, Math.floor(p.length / CHEVRON_EVERY_M)));
    for (let i = 1; i <= arrows; i++) add(chevron(p, (p.length * i) / (arrows + 1), width), 'chevron', WELL_TOP_M + 0.015, WELL_TOP_M + 0.04);
  }
  return { blocks, middle: p.point(p.length / 2, 0) };
}

/** Steps whose slope is not mapped: treads lying in the floor between two low edges, no direction. */
export function flatSteps(way: readonly XY[], width: number, base: number): Block[] {
  const p = path(way, width);
  const half = width / 2, side = Math.min(SIDE_STAIR_M, width / 4), inner = half - side;
  const blocks: Block[] = [];
  const add = (ring: XY[], tint: StairTint, height: number) => blocks.push({ ring, tint, base: base + FLOOR_M, height: base + height });
  add(p.strip(0, p.length, inner, -inner), 'flat', WELL_TOP_M);
  const count = Math.max(1, Math.round(p.length / WELL_TREAD_EVERY_M)), step = p.length / count;
  for (let i = 0; i < count; i++) add(p.strip(i * step, i * step + NOSE_M, inner, -inner), 'nose', WELL_TOP_M + 0.015);
  for (const s of [1, -1]) add(p.strip(0, p.length, s * half, s * inner), 'stringer', WELL_TOP_M + 0.12);
  return blocks;
}
