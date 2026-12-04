import { describe, expect, it } from 'vitest';
import { levelNames, trackRange } from './levelnames';
import type { OsmObject, Tags } from './osm';

const way = (tags: Tags): OsmObject => ({ type: 'way', id: 1, tags });

describe('level names', () => {
  it('takes the commonest level:ref of things on one level only', () => {
    const names = levelNames([
      way({ level: '0', 'level:ref': 'E' }), way({ level: '0', 'level:ref': 'E' }), way({ level: '0', 'level:ref': 'X' }),
      way({ level: '0;1', 'level:ref': 'Z' }), way({ level: '1', indoor: 'level', name: 'Galerie' }), way({ level: '2', 'level:ref': 'a very long description' }),
    ], [0, 1, 2], []);
    expect(names.get(0)!.ref).toBe('E');
    expect(names.get(1)!.ref).toBe('Galerie');
    expect(names.get(2)!.ref).toBeUndefined();
  });
  it('describes a level by a corridor named as one, and by its tracks', () => {
    const names = levelNames([way({ level: '0', indoor: 'corridor', name: 'Eingangsebene' }), way({ level: '0', indoor: 'corridor', name: 'Treppenhaus Parkdeck' })], [0, -2], [
      { line: [], level: -2, ref: '8' }, { line: [], level: -2, ref: '1' }, { line: [], level: -2, ref: '2' },
    ]);
    expect(names.get(0)!.caption).toBe('Eingangsebene');
    expect(names.get(-2)!.caption).toBe('Gleis 1–8');
    expect(trackRange(['11', '2', '11'])).toBe('Gleis 2–11');
    expect(trackRange([''])).toBe('');
  });
});
