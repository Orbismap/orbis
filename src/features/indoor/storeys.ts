// The merged shapes of one level: a continuous floor (the areas on it, grown a little so that neighbours join, and the building from the
// ground up) with a wall round its edge, and all walls as one shape with the door openings cut out. Pure, local metres.
import { simplifyLine } from '../../core/geo';
import { grow, ringArea, subtract, unionAll, type Poly } from './geometry';
import { FLOOR_GROW_M, FLOOR_HOLE_M2, WALL_OUTER_M } from './measures';
import { buildWalls, type Door, type WallSource } from './walls';

export interface StoreyInput {
  level: number;
  /** areas on the level: grown before they join the floor */
  areas: readonly Poly[];
  /** building outlines standing on the level: taken as they are */
  buildings: readonly Poly[];
  /** the floors under the tracks of the level */
  beds?: readonly Poly[];
  /** room outlines and wall ways on the level */
  walls: readonly WallSource[];
  doors: readonly Door[];
}
export interface Storey {
  floor: Poly[];
  walls: Poly[];
  /** how often a polygon operation gave up */
  failed: number;
}

/** an edge vertex this close to the straight line goes: the grown corners leave small steps */
const EDGE_TOL_M = 0.15;

export function buildStorey({ level, areas, buildings, beds = [], walls, doors }: StoreyInput): Storey {
  const parts: Poly[] = [...buildings, ...beds];
  // the area itself too: a thin part that folds over when grown is then still floor
  for (const area of areas) parts.push(area, grow(area, FLOOR_GROW_M));
  const ground = unionAll(parts);
  // slivers left between neighbouring areas are floor, not courtyards
  const floor = ground.shape.map((poly) => [poly[0]!, ...poly.slice(1).filter((hole) => ringArea(hole) >= FLOOR_HOLE_M2)]);

  // half levels are landings and galleries: no wall round their edge
  const edges: WallSource[] = Number.isInteger(level)
    ? floor.flatMap((poly) => poly.map((ring) => ({ points: simplifyLine(ring, EDGE_TOL_M), levels: [level], thickness: WALL_OUTER_M, outline: true })))
    : [];
  const built = buildWalls([...edges, ...walls.map((w) => ({ ...w, levels: [level] }))], doors).byLevel.get(level);
  if (!built) return { floor, walls: [], failed: ground.failed };

  const whole = unionAll(built.full.map((r) => [r]));
  const open = subtract(whole.shape, built.gaps.map((r) => [r]));
  return {
    floor,
    walls: open ?? built.pieces.map((r) => [r]),
    failed: ground.failed + whole.failed + (open ? 0 : 1),
  };
}
