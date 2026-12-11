import type { JSX } from 'preact';

/**
 * The Orbis apps. This build serves most of them; the hostname (or `?mode=`) decides which one boots, see `src/entry.ts`.
 * Apps with their own repository and build (EXTERNAL) are always opened on their real host.
 */
export type ProjectId = 'map' | 'navi' | 'wetter' | 'bahn' | 'find' | 'solar';

export interface Project {
  id: ProjectId;
  name: string;
  icon: () => JSX.Element;
}

const svg = (children: JSX.Element) => (
  <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    {children}
  </svg>
);

export const PROJECTS: readonly Project[] = [
  {
    id: 'map',
    name: 'Karten',
    icon: () => svg(<path d="M2.5 5.5 7 3.5l6 2 4.5-2v11l-4.5 2-6-2-4.5 2zM7 3.5v11M13 5.5v11" />),
  },
  {
    id: 'navi',
    name: 'Navigation',
    icon: () => svg(<path d="M16.5 3.5 3.5 8.75l5.9 2.1 2.1 5.9z" fill="currentColor" fill-opacity=".18" />),
  },
  {
    id: 'wetter',
    name: 'Wetter',
    icon: () => svg(<path d="M5.5 15.5a3.5 3.5 0 0 1-.4-6.98 4.5 4.5 0 0 1 8.7-.52A3.75 3.75 0 0 1 14 15.5z" />),
  },
  {
    id: 'bahn',
    name: 'Bus & Bahn',
    icon: () => svg(<path d="M6.5 3h7A2.5 2.5 0 0 1 16 5.5v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7A2.5 2.5 0 0 1 6.5 3zM4 9.5h12M7 12h.01M13 12h.01M7 14.5l-1.5 2.5M13 14.5l1.5 2.5" />),
  },
  {
    id: 'find',
    name: 'Find',
    icon: () => svg(<path d="M16.5 3.5 3.5 9l5.5 2 2 5.5z" />),
  },
  {
    id: 'solar',
    name: 'Sonnensystem',
    icon: () => svg(<path d="M10 7.75a2.25 2.25 0 1 1 0 4.5 2.25 2.25 0 0 1 0-4.5zM2.5 10c0-2.2 3.36-4 7.5-4s7.5 1.8 7.5 4-3.36 4-7.5 4-7.5-1.8-7.5-4zM16.25 6.6a.9.9 0 1 1 0 1.8.9.9 0 0 1 0-1.8z" />),
  },
];

/** The subdomain of each app on the real hosts. */
const HOSTS: Record<ProjectId, string> = { map: 'maps', navi: 'navi', wetter: 'wetter', bahn: 'bahn', find: 'find', solar: 'solar' };

/** Apps built in their own repository (Orbismap/solarsystem): no `?mode=` here, always their real host. */
const EXTERNAL: ReadonlySet<ProjectId> = new Set(['solar']);

/** Address of another Orbis app: swaps the subdomain on the real hosts, uses `?mode=` everywhere else (local, previews). */
export function projectUrl(id: ProjectId): string {
  if (EXTERNAL.has(id)) return `https://${HOSTS[id]}.maltee.dev/`;
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  const { hostname } = url;
  const own = new RegExp(`^(${[...new Set(Object.values(HOSTS))].join('|')})\\.`);
  if (own.test(hostname)) url.hostname = hostname.replace(own, `${HOSTS[id]}.`);
  else url.searchParams.set('mode', id);
  return url.toString();
}
