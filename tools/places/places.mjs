// Kategorien und Felder der Orte. Eine Kategorie = eine Schnellwahl der Suche in der Nähe („Apotheke“) und das Symbol der
// Ortsseite. `match` prüft die Tags der Reihe nach, die erste passende Kategorie gewinnt. `noName`: auch ohne Namen sinnvoll.
export const CATEGORIES = [
  { id: 'essen', label: 'Essen', match: ['amenity=restaurant', 'amenity=fast_food', 'amenity=food_court'] },
  { id: 'cafe', label: 'Café', match: ['amenity=cafe', 'amenity=ice_cream'] },
  { id: 'bar', label: 'Bar & Kneipe', match: ['amenity=bar', 'amenity=pub', 'amenity=biergarten', 'amenity=nightclub'] },
  { id: 'supermarkt', label: 'Supermarkt', match: ['shop=supermarket', 'shop=convenience', 'shop=bakery', 'shop=butcher', 'shop=greengrocer', 'shop=beverages', 'shop=kiosk', 'shop=deli', 'shop=health_food'] },
  { id: 'apotheke', label: 'Apotheke', match: ['amenity=pharmacy', 'healthcare=pharmacy'] },
  { id: 'arzt', label: 'Arzt & Klinik', match: ['amenity=doctors', 'amenity=dentist', 'amenity=clinic', 'amenity=hospital', 'healthcare=doctor', 'healthcare=dentist', 'healthcare=clinic', 'healthcare=hospital', 'healthcare=physiotherapist', 'healthcare=optometrist'] },
  { id: 'tanken', label: 'Tanken & Laden', noName: true, match: ['amenity=fuel', 'amenity=charging_station'] },
  { id: 'geld', label: 'Bank & Geldautomat', noName: true, match: ['amenity=bank', 'amenity=atm'] },
  { id: 'wc', label: 'Toilette', noName: true, match: ['amenity=toilets'] },
  { id: 'unterkunft', label: 'Unterkunft', match: ['tourism=hotel', 'tourism=hostel', 'tourism=guest_house', 'tourism=motel', 'tourism=apartment', 'tourism=camp_site'] },
  { id: 'sehenswert', label: 'Sehenswertes', match: ['tourism=attraction', 'tourism=museum', 'tourism=gallery', 'tourism=viewpoint', 'tourism=zoo', 'tourism=theme_park', 'tourism=aquarium'] },
  { id: 'post', label: 'Post & Paket', noName: true, match: ['amenity=post_office', 'amenity=parcel_locker'] },
  { id: 'bildung', label: 'Bildung & Kultur', match: ['amenity=library', 'amenity=school', 'amenity=kindergarten', 'amenity=university', 'amenity=college', 'amenity=theatre', 'amenity=cinema', 'amenity=arts_centre'] },
  { id: 'amt', label: 'Amt & Polizei', match: ['amenity=townhall', 'amenity=police', 'amenity=fire_station', 'office=government', 'amenity=courthouse'] },
  { id: 'sport', label: 'Sport & Freizeit', match: ['leisure=fitness_centre', 'leisure=sports_centre', 'leisure=swimming_pool', 'leisure=playground', 'leisure=park', 'leisure=garden'] },
  { id: 'laden', label: 'Geschäft', match: ['shop='] }, // alle übrigen shop=* außer unten ausgeschlossenen
  { id: 'dienst', label: 'Dienstleistung', match: ['craft=', 'office=', 'amenity=car_rental', 'amenity=car_wash', 'amenity=bicycle_rental', 'amenity=laundry'] },
];

const NO_SHOP = new Set(['vacant', 'no', 'yes']);
const NO_VAL = new Set(['no', 'none']);

export function categorize(tags) {
  for (const c of CATEGORIES) {
    for (const m of c.match) {
      const [k, v] = m.split('=');
      const t = tags[k];
      if (!t || NO_VAL.has(t)) continue;
      if (v === '' ? !(k === 'shop' && NO_SHOP.has(t)) : t === v) return c;
    }
  }
  return null;
}

/** Kurze Felder (spart Platz in den Kacheln). Leere und Standardwerte fehlen. */
export function record(tags, cat, lng, lat, id) {
  const n = tags.name ?? tags.brand ?? tags.operator;
  if (!n && !cat.noName) return null;
  const addr = [[tags['addr:street'], tags['addr:housenumber']].filter(Boolean).join(' '), [tags['addr:postcode'], tags['addr:city']].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const r = {
    i: id, // OSM-Objekt (n123, w123, r123)
    c: cat.id,
    n,
    o: tags.opening_hours,
    p: tags.phone ?? tags['contact:phone'],
    w: tags.website ?? tags['contact:website'],
    a: addr || undefined,
    b: tags.brand && tags.brand !== n ? tags.brand : undefined,
    r: tags.wheelchair === 'yes' || tags.wheelchair === 'limited' || tags.wheelchair === 'no' ? tags.wheelchair[0] : undefined, // y / l / n
    k: tags.cuisine,
    t: tags.amenity ?? tags.shop ?? tags.tourism ?? tags.healthcare ?? tags.leisure ?? tags.craft ?? tags.office, // Unterart (pharmacy, bakery …)
  };
  for (const k of Object.keys(r)) if (r[k] === undefined || r[k] === '') delete r[k];
  return r;
}
