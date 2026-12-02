import { describe, expect, it } from 'vitest';
import { coveredByLandmark } from './covered';

const GOLDEN_GATE: [number, number, number, number] = [-122.481, 37.808, -122.47, 37.83];
const span = { tunnel: false, line: [[-122.479, 37.81], [-122.4785, 37.82], [-122.478, 37.829]] as [number, number][] };

describe('coveredByLandmark', () => {
  it('is true for a bridge whose middle lies in a landmark footprint', () => {
    expect(coveredByLandmark(span, [GOLDEN_GATE])).toBe(true);
  });
  it('is false without landmarks, outside them, and for tunnels', () => {
    expect(coveredByLandmark(span, [])).toBe(false);
    expect(coveredByLandmark({ ...span, line: [[13.4, 52.5], [13.41, 52.5]] }, [GOLDEN_GATE])).toBe(false);
    expect(coveredByLandmark({ ...span, tunnel: true }, [GOLDEN_GATE])).toBe(false);
  });
  it('keeps the approach viaduct whose middle is outside the footprint', () => {
    expect(coveredByLandmark({ tunnel: false, line: [[-122.4, 37.8], [-122.39, 37.8]] }, [GOLDEN_GATE])).toBe(false);
  });
});
