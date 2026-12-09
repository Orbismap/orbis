import { defineKey } from '../define';

export default defineKey({
  id: 'mapillary',
  name: 'Mapillary',
  group: 'karte',
  unlocks: 'Straßenbilder mit eigenem Tageskontingent',
  url: 'https://www.mapillary.com/dashboard/developers',
  steps: ['Kostenlos bei Mapillary registrieren.', 'Unter „Developers“ eine Anwendung anlegen.', 'Den „Client Token“ der Anwendung kopieren und hier einfügen.'],
  placeholder: 'MLY|…',
  validate: (v) => /^MLY\|\d+\|[A-Za-z0-9]+$/.test(v.trim()),
});
