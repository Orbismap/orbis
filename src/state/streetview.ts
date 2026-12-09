// The open street photo (features/streetview). Kept out of the link and the storage: it holds the token.
import { signal } from '@preact/signals';
import type { PhotoMode } from '../data/mapillary';

export interface StreetViewRequest { imageId: string; token: string; mode: PhotoMode }

/** Each click makes a new object, so asking for the same photo again jumps back to it. */
export const streetView = signal<StreetViewRequest | null>(null);

export const openStreetView = (r: StreetViewRequest) => void (streetView.value = { ...r });
export const closeStreetView = () => void (streetView.value = null);
