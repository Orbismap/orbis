// What the map and the indoor worker say to each other.
import type { LngLat } from '../../core/geo';
import type { IndoorScene } from './build';
import type { Look } from './source';

export type IndoorRequest = { id: number } & ({ op: 'open'; url: string } | { op: 'look'; at: LngLat } | { op: 'scene'; key: string; level: number });
export type IndoorReply = { id: number } & ({ ok: true; result: Look | IndoorScene | null } | { ok: false; error: string });
