// The colours of roads at street scale, shared by the flat road surface (layers/verkehr/strassenmarkierungen.ts) and the 3D bridge decks of
// Orbis Pro (pro/bruecken/), so that a deck reads as the same road that runs onto it. sRGB hex, as MapLibre takes them.
import type { RoadColours } from '../ext/types';

export type { RoadColours };

export const ROAD_COLOURS: Record<'dark' | 'light', RoadColours> = {
  dark: { asphalt: '#262a35', mark: '#c3c9d6', foot: '#3b4660', cycle: '#35505a', kerb: '#364058', bridgeKerb: '#56627f' },
  light: { asphalt: '#8b9099', mark: '#f8f6f2', foot: '#d8d2c8', cycle: '#a3c7b2', kerb: '#70757e', bridgeKerb: '#5f646d' },
};
