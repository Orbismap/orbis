import { describe, expect, it } from 'vitest';
import { germanHolidays, momentAt, openState, parseHours, stateText } from './hours';

// 2026-11-30 is a Monday. `at` builds the moment at the place (Europe/Berlin) from a UTC time.
const at = (iso: string, state = 'BE') => momentAt(new Date(iso), 'Europe/Berlin', state);
const text = (oh: string, iso: string, state = 'BE') => stateText(openState(parseHours(oh), at(iso, state)));

describe('parseHours', () => {
  it('reads the common patterns and gives up on the rest', () => {
    for (const ok of ['Mo-Fr 09:00-18:00; Sa 10:00-14:00', '24/7', 'Mo-Su 10:00-22:00', '10:00-18:00', 'Mo-Fr 08:00-12:00,14:00-18:00', 'Mo-Fr 09:00-18:00, Sa 10:00-14:00', 'Mo-Sa 09:00-20:00; PH off', 'Mo-Fr 09:00-18:00; PH closed', 'Mo-Su,PH 11:00-23:00'])
      expect(parseHours(ok), ok).not.toBeNull();
    for (const bad of ['"nach Vereinbarung"', 'Mo-Fr sunrise-sunset', 'Apr-Oct Mo-Fr 09:00-18:00', 'Mo-Fr 09:00+', 'week 1-53 Mo 10:00-12:00', 'SH off', '', 'Mo-Fr 25:00-26:00'])
      expect(parseHours(bad), bad).toBeNull();
  });
});

describe('openState', () => {
  const shop = 'Mo-Fr 09:00-18:00; Sa 10:00-14:00';
  it('open, closing soon, closed, and when it opens next', () => {
    expect(text(shop, '2026-11-30T10:00:00Z')).toBe('Geöffnet · bis 18:00 Uhr'); // Mo 11:00 local
    expect(openState(parseHours(shop), at('2026-11-30T16:30:00Z'))).toMatchObject({ state: 'open', soon: true }); // 17:30
    expect(text(shop, '2026-11-30T18:00:00Z')).toBe('Geschlossen · öffnet morgen 09:00 Uhr'); // 19:00
    expect(text(shop, '2026-12-04T18:00:00Z')).toBe('Geschlossen · öffnet morgen 10:00 Uhr'); // Fr evening → Sa
    expect(text(shop, '2026-12-05T14:00:00Z')).toBe('Geschlossen · öffnet Mo 09:00 Uhr'); // Sa 15:00 → Mo
  });
  it('uses the local time zone, summer and winter', () => {
    expect(text('Mo-Su 10:00-20:00', '2026-06-01T07:30:00Z')).toBe('Geschlossen · öffnet heute 10:00 Uhr'); // 09:30 CEST
    expect(text('Mo-Su 10:00-20:00', '2026-06-01T08:30:00Z')).toBe('Geöffnet · bis 20:00 Uhr'); // 10:30 CEST
    expect(text('Mo-Su 10:00-20:00', '2026-12-01T08:30:00Z')).toBe('Geschlossen · öffnet heute 10:00 Uhr'); // 09:30 CET
  });
  it('treats times past midnight as belonging to the day before', () => {
    const bar = 'Fr,Sa 20:00-03:00';
    expect(text(bar, '2026-12-05T01:00:00Z')).toBe('Geöffnet · bis 03:00 Uhr'); // Sa 02:00 local, opened Fr
    expect(text(bar, '2026-12-06T01:00:00Z')).toBe('Geöffnet · bis 03:00 Uhr'); // So 02:00, opened Sa
    expect(text(bar, '2026-12-07T01:00:00Z')).toBe('Geschlossen · öffnet Fr 20:00 Uhr'); // Mo 02:00
    expect(text('Mo-Su 06:00-00:00', '2026-11-30T22:30:00Z')).toBe('Geöffnet · bis 00:00 Uhr'); // 23:30
  });
  it('24/7 and spans that run into each other', () => {
    expect(text('24/7', '2026-11-30T10:00:00Z')).toBe('Geöffnet');
    expect(text('Mo-Su 00:00-24:00', '2026-11-30T10:00:00Z')).toBe('Geöffnet');
  });
  it('public holidays: PH off closes, PH rule replaces the weekday', () => {
    // 25 Dec 2026 is a Friday, 26 Dec a Saturday (also a holiday), so it opens again on Monday
    expect(text('Mo-Sa 09:00-20:00; PH off', '2026-12-25T10:00:00Z')).toBe('Geschlossen · öffnet Mo 09:00 Uhr');
    expect(text('Mo-Sa 09:00-20:00; PH off', '2026-12-24T10:00:00Z')).toBe('Geöffnet · bis 20:00 Uhr');
    expect(text('Mo-Fr 09:00-18:00; PH 11:00-14:00', '2026-12-25T10:30:00Z')).toBe('Geöffnet · bis 14:00 Uhr');
    // without a PH rule a holiday counts as a normal day
    expect(text('Mo-Fr 09:00-18:00', '2026-12-25T10:30:00Z')).toBe('Geöffnet · bis 18:00 Uhr');
  });
  it('unknown text stays unknown', () => {
    expect(stateText(openState(parseHours('nach Vereinbarung'), at('2026-11-30T10:00:00Z')))).toBe('Öffnungszeiten unbekannt');
  });
});

describe('germanHolidays', () => {
  it('differs by state', () => {
    expect(germanHolidays(2026, 'HE').has('06-04')).toBe(true); // Fronleichnam, Easter 5 Apr 2026
    expect(germanHolidays(2026, 'BE').has('06-04')).toBe(false);
    expect(germanHolidays(2026, 'BE').has('03-08')).toBe(true); // Frauentag
    expect(germanHolidays(2026, 'HE').has('04-03')).toBe(true); // Karfreitag
    expect(germanHolidays(2026, 'HE').has('04-06')).toBe(true); // Ostermontag
    expect(germanHolidays(2026, 'SN').has('11-18')).toBe(true); // Buß- und Bettag
  });
});
