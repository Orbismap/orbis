// Mapillary street photos: the client token, and the search for the photo at a clicked point. 360° photos come first,
// an ordinary (2D) photo only where there is no panorama nearby.

/** Client token of this build (public by design, it ends up in every tile address). A user's own key goes before it. */
export const BUILTIN_TOKEN = (import.meta.env?.VITE_MAPILLARY_TOKEN ?? '').trim() || undefined;

const TILES = 'https://tiles.mapillary.com/maps/vtp/';
/** Coverage as recorded, and the same matched to the streets ("computed"). The token goes at the end. */
export const COVERAGE_TILES = `${TILES}mly1_public/2/{z}/{x}/{y}?access_token=`;
export const MATCHED_TILES = `${TILES}mly1_computed_public/2/{z}/{x}/{y}?access_token=`;

/**
 * Mapillary's three views of the coverage. It does not hand them out, so they are rebuilt here: 'beste' is the matched
 * coverage from `GOOD_QUALITY` on, 'fehlend' the same plus the streets without any of it.
 */
export type Coverage = 'beste' | 'alle' | 'fehlend';
/** Of Mapillary's quality score (0 to 1). Measured: panoramas lie around 0.88; of the 2D sequences this leaves out the weakest fifth. */
export const GOOD_QUALITY = 0.6;
const GRAPH = 'https://graph.mapillary.com/images';

/** 'bevorzugt': 360° first, 2D as the replacement; 'nur360': panoramas only. */
export type PhotoMode = 'bevorzugt' | 'nur360';

export interface Photo { id: string; pano: boolean; at: [lng: number, lat: number]; time: number }

interface GraphImage {
  id: string;
  is_pano?: boolean;
  captured_at?: number;
  geometry?: { coordinates: [number, number] };
  computed_geometry?: { coordinates: [number, number] };
}

export function parsePhotos(json: unknown): Photo[] {
  const data = (json as { data?: GraphImage[] } | null)?.data ?? [];
  return data.flatMap((d) => {
    const at = (d.computed_geometry ?? d.geometry)?.coordinates;
    return d.id && at ? [{ id: String(d.id), pano: d.is_pano === true, at, time: d.captured_at ?? 0 }] : [];
  });
}

const M_PER_DEG = 111_320;
const metres = (a: [number, number], b: [number, number]) =>
  Math.hypot((a[0] - b[0]) * Math.cos((b[1] * Math.PI) / 180), a[1] - b[1]) * M_PER_DEG;

/** West, south, east, north of the square with `radius` metres around a point. */
export function bboxAround([lng, lat]: [number, number], radius: number): [number, number, number, number] {
  const dy = radius / M_PER_DEG;
  const dx = dy / Math.max(0.05, Math.cos((lat * Math.PI) / 180));
  return [lng - dx, lat - dy, lng + dx, lat + dy];
}

/** The nearest panorama; without one the nearest 2D photo (not with 'nur360'). */
export function pickPhoto(photos: Photo[], at: [number, number], mode: PhotoMode): Photo | null {
  const nearest = (list: Photo[]) =>
    list.reduce<Photo | null>((best, p) => (!best || metres(p.at, at) < metres(best.at, at) ? p : best), null);
  return nearest(photos.filter((p) => p.pano)) ?? (mode === 'nur360' ? null : nearest(photos));
}

/** Search radius in metres for a click: what a fingertip covers at this zoom, never so wide that the answer gets cut off. */
export function searchRadius(zoom: number, lat: number): number {
  const metresPerPixel = (40_075_017 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
  return Math.min(60, Math.max(20, metresPerPixel * 14));
}

export async function findPhoto(token: string, at: [number, number], radius: number, mode: PhotoMode, signal?: AbortSignal): Promise<Photo | null> {
  const search = async (panoOnly: boolean): Promise<Photo[]> => {
    const q = new URLSearchParams({
      fields: 'id,is_pano,captured_at,geometry,computed_geometry',
      bbox: bboxAround(at, radius).map((v) => v.toFixed(6)).join(','),
      limit: '500',
      ...(panoOnly ? { is_pano: 'true' } : {}),
    });
    const res = await fetch(`${GRAPH}?${q}`, { headers: { Authorization: `OAuth ${token}` }, signal });
    if (!res.ok) throw new Error(`Mapillary ${res.status}`);
    return parsePhotos(await res.json());
  };
  // panoramas are asked for on their own: in a busy street the 2D photos would push them out of the answer
  const pano = pickPhoto(await search(true), at, 'nur360');
  if (pano || mode === 'nur360') return pano;
  return pickPhoto(await search(false), at, mode);
}

/**
 * While walking from panorama to panorama the viewer only offers panoramas. At the end of the 360° coverage (nothing to
 * either side, at most the way back) the 2D photos are let in again.
 */
export function panoDeadEnd(sequence: { cached: boolean; edges: unknown[] }, spatial: { cached: boolean; edges: unknown[] }): boolean {
  return sequence.cached && spatial.cached && spatial.edges.length === 0 && sequence.edges.length < 2;
}
