import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROJECTS, projectUrl } from './projects';

const at = (href: string) => vi.stubGlobal('window', { location: { href } });

describe('Orbis apps', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists the apps of the menu', () => {
    expect(PROJECTS.map((p) => p.id)).toEqual(['map', 'navi', 'wetter', 'bahn', 'find', 'solar']);
  });

  it('swaps the subdomain on the real hosts', () => {
    at('https://find.maltee.dev/?x=1#y');
    expect(projectUrl('map')).toBe('https://maps.maltee.dev/');
    expect(projectUrl('wetter')).toBe('https://wetter.maltee.dev/');
    at('https://maps.maltee.dev/');
    expect(projectUrl('find')).toBe('https://find.maltee.dev/');
    expect(projectUrl('bahn')).toBe('https://bahn.maltee.dev/');
    at('https://bahn.maltee.dev/');
    expect(projectUrl('map')).toBe('https://maps.maltee.dev/');
  });

  it('opens Navigation on its own host', () => {
    at('https://find.maltee.dev/');
    expect(projectUrl('navi')).toBe('https://navi.maltee.dev/');
    at('https://maps.maltee.dev/?x=1');
    expect(projectUrl('navi')).toBe('https://navi.maltee.dev/');
    at('https://navi.maltee.dev/');
    expect(projectUrl('map')).toBe('https://maps.maltee.dev/');
    at('http://localhost:5173/?mode=find');
    expect(projectUrl('navi')).toBe('http://localhost:5173/?mode=navi');
  });

  it('opens apps with their own build on their real host', () => {
    at('https://maps.maltee.dev/');
    expect(projectUrl('solar')).toBe('https://solar.maltee.dev/');
    at('http://localhost:5173/?mode=find');
    expect(projectUrl('solar')).toBe('https://solar.maltee.dev/');
    at('https://solar.maltee.dev/#earth');
    expect(projectUrl('map')).toBe('https://maps.maltee.dev/');
  });

  it('uses the mode parameter elsewhere', () => {
    at('http://localhost:5173/?mode=find&pos=1,2');
    expect(projectUrl('wetter')).toBe('http://localhost:5173/?mode=wetter');
  });
});
