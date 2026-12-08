import { describe, expect, it } from 'vitest';
import { widthsBeside, type BesideLine } from './roadbeside';

const line = (y: number, o: Partial<BesideLine> = {}): BesideLine => ({ pts: [[0, y], [100, y]], w: 9, level: 0, takes: true, ...o });

describe('widthsBeside', () => {
  it('makes two carriageways no wider than they are apart', () => {
    expect(widthsBeside([line(0), line(8)])).toEqual([8, 8]);
    expect(widthsBeside([line(0), line(8, { pts: [[100, 8], [0, 8]] })])).toEqual([8, 8]);
  });
  it('leaves alone what has room, is on another level or is no oneway road', () => {
    expect(widthsBeside([line(0), line(12)])).toEqual([9, 9]);
    expect(widthsBeside([line(0), line(8, { level: 1 })])).toEqual([9, 9]);
    expect(widthsBeside([line(0), line(8, { takes: false })])).toEqual([9, 9]);
  });
  it('is not narrowed by a road that crosses it or only touches it', () => {
    expect(widthsBeside([line(0), line(0, { pts: [[50, -40], [50, 40]] })])).toEqual([9, 9]);
    expect(widthsBeside([line(0), line(8, { pts: [[50, 8], [56, 8]] })])[0]).toBe(9);
  });
});
