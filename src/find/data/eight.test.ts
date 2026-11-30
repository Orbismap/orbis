import { describe, expect, it } from 'vitest';
import { FRAMES, onEight, onPhone, poseAt } from './eight';

describe('calibration eight', () => {
  it('starts in the middle with the phone upright and the screen towards the viewer', () => {
    expect(poseAt(0)).toMatchObject({ at: [0, 0], roll: -90, pitch: 0, arrow: null });
  });

  it('rolls the phone across before it leaves the middle', () => {
    expect(poseAt(30).at).toEqual(onEight(0));
    expect(poseAt(30).roll).toBeGreaterThan(-20);
  });

  it('tips it onto its back on the way round and up again', () => {
    expect(poseAt(75).pitch).toBeGreaterThan(90);
    expect(poseAt(120).pitch).toBe(0);
  });

  it('moves without a jump, also where one round ends', () => {
    let before = onPhone(poseAt(FRAMES))([54, 29, 5]);
    for (let frame = 0; frame <= FRAMES; frame += 0.5) {
      const now = onPhone(poseAt(frame))([54, 29, 5]);
      expect(Math.hypot(now[0] - before[0], now[1] - before[1])).toBeLessThan(frame === 0 ? 0.001 : 20);
      before = now;
    }
  });
});
