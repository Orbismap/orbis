import { describe, expect, it } from 'vitest';
import { featureLevels, onShownLevel, parseLevels } from './levels';

describe('parseLevels', () => {
  it('reads single values, lists in any order and decimals', () => {
    expect(parseLevels('0')).toEqual([0]);
    expect(parseLevels('1;0')).toEqual([0, 1]);
    expect(parseLevels('-2;-1.7')).toEqual([-2, -1.7]);
    expect(parseLevels('-0.5')).toEqual([-0.5]);
    expect(parseLevels(' 2 ; 0;2 ')).toEqual([0, 2]);
    expect(Object.is(parseLevels('-0')[0], 0)).toBe(true);
  });
  it('reads ranges, also with negative ends', () => {
    expect(parseLevels('0-2')).toEqual([0, 1, 2]);
    expect(parseLevels('-4--2')).toEqual([-4, -3, -2]);
    expect(parseLevels('-1-1;3')).toEqual([-1, 0, 1, 3]);
    expect(parseLevels('2-0')).toEqual([0, 1, 2]);
  });
  it('skips junk and implausible values', () => {
    expect(parseLevels('EG;1;;0,5')).toEqual([1]);
    expect(parseLevels('0-41')).toEqual([]);
    expect(parseLevels('0-40')).toHaveLength(41);
    expect(parseLevels('500;-201;3')).toEqual([3]);
    expect(parseLevels(undefined)).toEqual([]);
  });
  it('joins level and repeat_on', () => {
    expect(featureLevels({ level: '0', repeat_on: '1-2' })).toEqual([0, 1, 2]);
    expect(featureLevels({})).toEqual([]);
  });
  it('draws half levels with the full level below them', () => {
    expect(onShownLevel(0, 0)).toBe(true);
    expect(onShownLevel(0.5, 0)).toBe(true);
    expect(onShownLevel(-0.5, -1)).toBe(true);
    expect(onShownLevel(1, 0)).toBe(false);
    expect(onShownLevel(-0.5, 0)).toBe(false);
  });
});
