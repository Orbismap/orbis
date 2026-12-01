# Orbis Navigation: Entwurf

Stand 30.11.2026. Vorbild und Quellen: [research/08-navigation-design.md](research/08-navigation-design.md).

## Wo es in Karten steckt

Navigation ist **keine eigene Anwendung**, sondern Karten mit anderer Oberfläche: gleicher Build, gleiche Karte
(`MapEngine`), gleiche Ortssuche, gleiche gesicherten Orte. Zwei Eingänge:

1. **App-Wechsler:** Eintrag „Navigation“ in `src/ui/hud/projects.tsx`, Adresse `https://navi.maltee.dev`
   (`projectUrl('navi')`; lokal `?mode=navi`). Der Host hängt als Custom Domain am selben Worker (`wrangler.jsonc`), ist eine
   eigene installierbare PWA (`public/navi/manifest.webmanifest`, Icons per `pnpm brand`) und hat keinen Service Worker: die
   Karten-App ist nicht für Offline gebaut. `src/entry.ts` kennt den Modus `navi`, bootet wie Karten und setzt `<html data-app="navi">`.
2. **Karten selbst:** In der Routenplanung (`RoutePanel`) steht unter dem Ergebnis „Navigation starten“. Start, Ziel,
   Zwischenstopps und Fortbewegung der Planung werden übernommen.

`App.tsx` zeigt, solange `naviActive` (Phase ≠ `idle`) gilt, `NaviLayout` statt Desktop-/Mobil-Layout. Nach CLAUDE.md:
**Mini-Hub** (`OrbisSwitcher project="navi"`), keine Seitenleiste, am Desktop und am Handy.
Wer aus der Routenplanung startet, landet nach „Beenden“ wieder dort; als App landet er bei „Wohin?“.

## Ablauf (Phasen in `src/state/navigation.ts`)

`search` („Wohin?“) → `preview` (Route und Alternativen, „Start“) → `driving` → `arrived`.
Das Fahren läuft über **Positionsmeldungen** (`onFix`): echte GPS-Meldungen (`watchPosition`) oder die **Simulation**
(4 Meldungen pro Sekunde entlang der Route, 1×/2×/4×). Die Simulation hat **keinen Knopf**: Sie dient Tests und Demos über
`__orbis.navigation.beginDrive(true)` (nur im Dev-Server oder mit `?smoke`). Beide durchlaufen denselben Code: auf die Route einrasten, Fortschritt,
Abseits-Erkennung, Ansagen, Warnungen.

| Datei | Aufgabe |
|---|---|
| `features/navigation/route.ts` | OSRM-Antwort → `NavRoute` (Manöver mit Pfeil, Banner-Text, Straße, Spuren, Position entlang der Linie) |
| `features/navigation/guide.ts` | reine Rechnung: einrasten, nächstes Manöver, „Dann“, Rest, Kamera-Plan |
| `features/navigation/voice.ts` | wann was gesagt wird, deutsche Sätze, Browser-Sprachausgabe |
| `features/navigation/speedlimit.ts` | Tempolimit aus OpenStreetMap |
| `features/navigation/sun.ts` | Tag/Nacht aus dem Sonnenstand |
| `features/navigation/map.ts` | Routenlinie, Fahrzeug, Blitzer, Folgekamera, Tag-/Nacht-Karte |
| `features/navigation/*.tsx`, `navigation.css` | Banner, Spuren, ETA-Leiste, Kartenknöpfe, Karten „Wohin?“/Vorschau/Ziel |
| `state/navigation.ts` | Zustand und Ablauf |

## Datenquelle

**OSRM auf `routing.openstreetmap.de`** (FOSSGIS). Kostenlos, ohne Schlüssel, und es ist der Server, den die
Routenplanung in Karten schon benutzt: ein Anbieter für beides, kein neuer Vertrag, nichts zu entscheiden.
Auto, Rad und zu Fuß, bis zu drei Routen, `steps=true` liefert Manöver **und Spurinformation** (`intersections[].lanes`).

Was die Quelle **nicht** liefert, und was wir daraus machen (geprüft am 30.11.2026 gegen den Server):

| Fehlt | Folge |
|---|---|
| Verkehr in Echtzeit | keine Verkehrsfarben, keine Verspätungsfarbe der Ankunftszeit, keine Staumeldungen |
| `exclude=toll/motorway/ferry` (Server antwortet „not supported“) | keine Option „Autobahn/Maut meiden“ |
| `annotations=maxspeed` | Tempolimit aus **Overpass** (`maxspeed` der Straße unter dem Fahrzeug), in Kacheln von ca. 1 km geholt und gemerkt. Kein Treffer, kein Schild. Nach `docs/research/07-overpass-instances.md` sind die Overpass-Server nicht zuverlässig: drei Server in Reihe, Ausfall = kein Schild, nie ein geratener Wert |
| Mautinfo, Ampeln, Zebrastreifen | nicht im Banner |

**Datenschutz:** Start und Ziel gehen an den Routenserver (wie in der Planung). Die laufende Position geht dorthin **nur bei
einer Neuberechnung** (dann als neuer Start). An Overpass geht nur die 1-km-Kachel, nicht die Position.

**Tragfähigkeit:** Der öffentliche OSRM-Server ist für gelegentliche Nutzung gedacht (Fair-Use-Richtlinie). Für viele Nutzer
braucht es eine eigene Instanz (OSRM oder Valhalla auf einem Server mit dem Deutschland-Auszug, ein Cloudflare-Worker kann
sie nicht ersetzen). Die Schnittstelle ist in `fetchNavRoutes` gekapselt, ein Wechsel ändert nur diese Funktion.
**Das kostet Geld, deshalb nicht umgesetzt.**

## Was von der Recherche gebaut ist

Gebaut: Banner mit Pfeil, Entfernung, Straße und Ausfahrt-Schild (`Richtung …`, `A 7`-Schild), Spurführung, „Dann“-Pille,
ETA-Leiste (Minuten groß, Strecke, Ankunft, rotes „Beenden“, ausklappbar), Tempo und Tempolimit (rot bei Überschreitung),
runde Knöpfe (Kompass/Zurück zum Fahrzeug, Zwischenstopp suchen, Ton, Routenübersicht), 3D-Folgekamera (60° Neigung, Zoom
nach Tempo, „Smart Zoom“ vor Spuren/Abbiegungen), Tag/Nacht automatisch nach Sonnenstand (umschaltbar), Routenlinie (Tag
Blau, Nacht Cyan, nur der Rest vor dem Fahrzeug), Blitzer-Warnung aus den Blitzer-Daten von Karten (Kachel und Ansage),
Neuberechnung bei mehr als 45 m Abstand über 4 s, Sprachsteuerung Ton an / Nur Warnungen / Stumm, Routenoptionen mit
Abwägung („+4 Min.“, „kürzere Strecke“), Querformat-Spalte wie bei Auto-Oberflächen, Wegbeschreibung, Zwischenstopp.

Bewusst nicht gebaut: Melden-Knopf (es gibt nichts, wohin gemeldet werden könnte), Gemini/KI-Stern, transparente Gebäude
(die Gebäudeebene gehört Karten), Verkehr, Maut, Live-Störungen, Street-View-Ziel, eigene CarPlay-/Android-Auto-Vorlage
(braucht eine native App).

## Grenzen und offene Punkte

- **Blitzerwarnung:** standardmäßig aus. Schalter im Optionsmenü der Fahrt, unter „Wegbeschreibung“ (`navBlitzer`, gemerkt). Aus = keine Abfrage, kein Banner, keine Ansage, keine Markierung. Rechtslage (§ 23 Abs. 1c StVO) vor einer Veröffentlichung noch prüfen, siehe `PLAN-ALLTAG.md`.

- **Nur metrisch** (km, km/h): die Einstellung für Einheiten wird nicht gelesen.
- **GPS im Browser:** Im Hintergrund stoppt die Ortung. Während der Fahrt hält `features/navigation/wakelock.ts` den Bildschirm per Wake Lock an und fordert ihn nach einem App-Wechsel neu an. Geht das nicht (ältere iOS-PWA, Energiesparmodus), bleibt der Bildschirm nicht an: auf dem Gerät testen, `wakeState` zeigt den Zustand.
- **Sprachausgabe** hängt von der Stimme des Geräts ab; ohne deutsche Stimme spricht der Browser mit seiner Standardstimme.
- **Aktive Ebenen** der Karte bleiben sichtbar (Navigation fasst keine Ebene an).
- **Sehr lange Routen:** Blitzer-Suche bricht bei zu vielen Kacheln ab (wie in der Planung), dann gibt es keine Warnung.
