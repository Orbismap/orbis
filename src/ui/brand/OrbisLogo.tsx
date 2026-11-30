import { ORBIS_LOGO } from './orbis-logo-path';

/** Orbis wordmark ("or/bis", stacked). Takes the text colour. Width follows from the height. */
export function OrbisLogo({ height = 24 }: { height?: number }) {
  const { x, y, width: w, height: h, path } = ORBIS_LOGO;
  return (
    <svg class="orbis-logo" width={(height * w) / h} height={height} viewBox={`${x} ${y} ${w} ${h}`} aria-label="Orbis" role="img" focusable="false">
      <path fill="currentColor" d={path} />
    </svg>
  );
}
