// Day or night for the driving map: the sun's height above the horizon at a place and time (NOAA's low-precision formulas,
// good to about a degree, which is plenty for switching a map theme).
const rad = Math.PI / 180;

/** Height of the sun in degrees above (positive) or below the horizon. */
export function sunElevation(t: number, lat: number, lng: number): number {
  const d = t / 86_400_000 + 2440587.5 - 2451545.0; // days since J2000
  const g = (357.529 + 0.98560028 * d) * rad;
  const q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const e = (23.439 - 0.00000036 * d) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = (18.697374558 + 24.06570982441908 * d) % 24;
  const lmst = (gmst * 15 + lng) * rad;
  const ha = lmst - ra;
  return Math.asin(Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(ha)) / rad;
}

/** Night for the map: after the sun has dropped below the horizon far enough that headlights are on (civil dusk, -4°). */
export const isNight = (t: number, lat: number, lng: number) => sunElevation(t, lat, lng) < -4;
