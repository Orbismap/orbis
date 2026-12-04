// Measures of the indoor plan (docs/INNENPLAN-PLAN.md), all in metres.

/** storey height: the vertical distance of two integer levels */
export const LEVEL_M = 3.2;
export const FLOOR_M = 0.3;
/** tops of the tinted areas above the floor; a little apart, so overlapping areas of different kinds do not flicker */
export const CORRIDOR_M = 0.34;
export const PLATFORM_M = 0.5;
export const ROOM_M = 0.4;
export const WALL_M = 3.5;
export const WALL_INNER_M = 0.6;
export const WALL_OUTER_M = 1.0;
/** shapes this close to each other belong to one venue */
export const VENUE_REACH_M = 25;
/** a group of fewer areas is no venue */
export const VENUE_MIN_AREAS = 3;
/** the venue shown is the one under the middle of the view, or this close to it */
export const FOCUS_REACH_M = 80;
/** the tiles read round the middle of the view reach this far */
export const READ_REACH_M = 350;
/** a venue is followed into its neighbouring tiles up to this many */
export const MAX_TILES = 36;
/** plans show from this zoom */
export const MIN_SHOW_ZOOM = 16;
/** the floor under a track, and what of it is drawn */
export const TRACK_FLOOR_M = 4.6;
export const TRACK_BED_M = 3;
export const BED_TOP_M = 0.32;
export const GAUGE_M = 1.435;
export const RAIL_WIDTH_M = 0.14;
export const TRACK_TOP_M = 0.42;
/** a track is cut off this far beyond the areas of its level */
export const TRACK_CLIP_M = 6;
/** the strip along a platform edge, and its top above the platform */
export const EDGE_WIDTH_M = 0.35;
export const EDGE_TOP_M = PLATFORM_M + 0.02;
/** the frame of an elevator shaft; the car stands inside it */
export const SHAFT_M = 0.18;
export const CAR_GAP_M = 0.28;
export const CAR_M = 1.5;
/** side of the square drawn for a column mapped as a node */
export const COLUMN_M = 0.6;
/** a long platform edge carries its track number about this often */
export const PLATFORM_LABEL_EVERY_M = 80;
/** badges of one kind closer than this are one (a bank of escalators) */
export const BADGE_MERGE_M = 4;
/** one "nach ..." for the openings side by side */
export const HINT_MERGE_M = 10;
/** the ground under a venue is level; around it, it meets the terrain over this distance */
export const PAD_BLEND_M = 14;
/** the outline is sampled for its height about this often */
export const PAD_SAMPLE_M = 12;
/** walls grow from the floor to their height between these zooms */
export const WALL_GROW_ZOOM: readonly [from: number, to: number] = [16, 17];
/** areas are grown by this before they join the floor of their level */
export const FLOOR_GROW_M = 0.25;
/** a smaller hole in a floor is a gap between two areas */
export const FLOOR_HOLE_M2 = 6;
export const ELEVATOR_M = 2.4;
/** side of the square drawn for an elevator mapped as a node */
export const ELEVATOR_SIDE_M = 2;
export const DOOR_M = 0.9;
export const DOOR_MIN_M = 0.7;
export const DOOR_MAX_M = 4;
/** a door node this close to an edge belongs to it */
export const DOOR_REACH_M = 0.5;
export const RISER_M = 0.17;
export const STAIR_WIDTH_M = 1.5;
export const ESCALATOR_WIDTH_M = 1.0;
/** thickness of a step's slab: the underside is stepped */
export const STEP_SLAB_M = 0.35;

// the sides of a flight: solid panels from below the tread to above it, a dark handrail on top
export const PANEL_BELOW_M = 0.45;
export const PANEL_STAIR_M = 0.85;
export const PANEL_ESCALATOR_M = 0.9;
export const RAIL_CAP_M = 0.1;
export const SIDE_STAIR_M = 0.13;
export const SIDE_ESCALATOR_M = 0.18;
/** the nosing strip along the front edge of a tread */
export const NOSE_M = 0.07;
// an opening in the floor (a flight leading down): above the platforms and rooms it may lie in
export const WELL_TOP_M = PLATFORM_M + 0.02;
export const WELL_PARAPET_M = 1.35;
export const WELL_TREAD_EVERY_M = 0.5;
export const WELL_TREAD_M = 0.34;
export const CHEVRON_EVERY_M = 2.2;
