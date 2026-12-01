import { describe, expect, it } from 'vitest';
import { holidaysKnown, regionOf } from './region';

describe('regionOf', () => {
  it('knows the German state and the time zone', () => {
    expect(regionOf('de', 'Hessen')).toEqual({ timeZone: 'Europe/Berlin', country: 'DE', state: 'HE' });
    expect(regionOf('DE', 'Baden-Württemberg')?.state).toBe('BW');
    expect(regionOf('DE', 'Thüringen')?.state).toBe('TH');
  });
  it('knows no holidays outside Germany and no zone outside Central Europe', () => {
    const at = regionOf('AT', 'Wien')!;
    expect(at.timeZone).toBe('Europe/Berlin');
    expect(holidaysKnown(at)).toBe(false);
    expect(regionOf('GB', 'England')).toBeNull();
    expect(regionOf(undefined, undefined)).toBeNull();
    expect(holidaysKnown(regionOf('DE', 'Berlin')!)).toBe(true);
    expect(holidaysKnown(regionOf('DE', undefined)!)).toBe(false);
  });
});
