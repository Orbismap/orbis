# 09 – OSM-Straßen realistisch zeichnen (Recherche, 07.12.2026)

Ergänzt `08-strassenmarkierungen.md` (Branch `claude/road-markings-data-source-44754f`) um vorhandene Programme und die Datenlage.

## Befund

Der größte Fehler heute ist die **Breite**, nicht das Renderverfahren. Die OpenFreeMap-Kacheln tragen weder `width` noch `lanes` noch
Parken oder Radstreifen; `render/roadnet.ts` rät nach Klasse, und zwar deutlich zu schmal.

Fahrbahnbreite in Berlin (Median aller Wege mit `width`, Bordstein zu Bordstein, also mit Parkstreifen), gegen unsere Werte:

| Klasse | Zweirichtung: OSM / wir | Einbahn: OSM / wir |
|---|---|---|
| primary | 11,6 / 7,2 | 9,0 / 7,2 |
| secondary | 12,0 / 6,5 | 9,0 / 4,0 |
| tertiary | 10,3 / 6,0 | 7,0 / 3,7 |
| residential | 7,0 / 5,0 | 6,0 / 3,1 |
| service | 5,0 / 2,6 | 5,0 / 2,6 |

## Datenlage in OSM

| Anteil der Wege | Berlin: width | lanes | parking | weltweit: width | lanes |
|---|---|---|---|---|---|
| primary | 7 % | 99 % | 73 % | 2 % | 71 % |
| secondary | 12 % | 93 % | 66 % | 2 % | 56 % |
| tertiary | 17 % | 75 % | 62 % | 2 % | 32 % |
| residential | 26 % | 13 % | 52 % | 1 % | 6 % |

Quellen: Berlin-Auszug vom 16.11.2026, [taginfo](https://taginfo.openstreetmap.org). In Berlin sind außerdem Flächen gezeichnet
(`area:highway`: Fahrbahnen, 3157 Verkehrsinseln, 999 Sperrflächen).

## Vorhandene Programme

| Projekt | Lizenz, Stand | Was es kann | Für uns |
|---|---|---|---|
| [OSM2World](https://github.com/tordanik/OSM2World) (Java) | MIT, aktiv | Spurlayout aus Tags, Breite, Kreuzungen, Übergänge nach `crossing:markings`, Höhen als Bedingungen | Regeln übernehmen (`RoadModule.java`) |
| [osm2streets](https://github.com/a-b-street/osm2streets) (Rust, WASM) | Apache-2.0, zuletzt 10/2025 | Spuren je Typ, Kreuzungsflächen, kurze Kreuzungen zusammenlegen, Markierungen, Haltelinien | Bestes Vorbild für Spuren und Markierungen |
| [Straßenraumkarte](https://github.com/osmberlin/strassenraumkarte) (PostGIS, QGIS) | Lizenz unklar, aktiv | Fahrbahn, Parken, Radstreifen, Stadtmöbel; sehr genau, wo kartiert | Vorbild für Aussehen und Breitenregeln, Code nicht übernehmen |
| [Streets GL](https://github.com/StrandedKitty/streets-gl) (TypeScript, WebGL2) | MIT, zuletzt 08/2025 | Breite und Spuren aus eigenen Kacheln, Markierungen als Texturen, Kreuzungspolygone | Texturen-Verfahren; unsere Sprache |
| [three-map-terrain](https://github.com/whidrubeld/three-map-terrain) | nicht geprüft | legt Flächen und Linien entlang der Geländedreiecke auf | Alternative zum Verformen des Geländes |
| [procedural-nyc](https://github.com/aiaal03/procedural-nyc), [sedan-drive](https://github.com/gcojocaru/sedan-drive) | nicht geprüft | Spurlinien auf dem Gelände; Eckradien, Haltelinien | kleine Beispiele zum Nachlesen |
| [osm-lanes](https://github.com/Graphmasters/osm-lanes) | Apache-2.0 | Spur-Tags auswerten, Spurschema als SVG | evtl. für `turn:lanes` |
| F4map | geschlossen | – | nichts übertragbar |

Die neueren kleinen Repos wurden nur über die Suche beschrieben, nicht im Code gelesen. Die OpenDRIVE-Konverter (osm2xodr u. a.) zielen auf
Fahrsimulatoren und bringen fürs Zeichnen nichts Neues.

Standardbreiten je Fahrstreifen: OSM2World 3,5 m, osm2streets 3,0 m (Zufahrt 2,0, Gehweg 1,5), Straßenraumkarte 3,0 m, Parken 2,2 m,
Radstreifen 1,5 m. Rangfolge der Breite bei OSM2World: Summe `width:lanes`, `width`, Spurzahl × Standard, Schätzung nach Klasse.

[Overture](https://docs.overturemaps.org/schema/reference/transportation/types/segment/width_rules/) hat ein Feld für die Breite; wie oft es
gefüllt ist, wurde nicht geprüft. Ein Spurfeld wurde nicht gefunden.

## Empfehlung

1. **Sofort, ohne neue Daten:** Standardbreiten in `roadnet.ts` anheben (Richtung der Tabelle oben, vorsichtiger außerhalb Europas). Erledigt am 07.12.2026; parallele
   Richtungsfahrbahnen werden nie breiter als ihr Abstand (`render/roadbeside.ts`).
2. **Dann echte Werte:** eine Ebene `roads` in den Hinweiskacheln (wie `brunnel.pmtiles`): `width`, `lanes*`, `turn:lanes`, `parking:*`,
   `cycleway:*`, `sidewalk`, `lane_markings`, `placement`. Zuordnung zu den Straßen wie in `bruecken3d/hint-match.ts`.
   Gemessen: Berlin 147 000 Wege = 2,9 MB (nur Zoom 14). Welt grob hochgerechnet 1 bis 2,5 GB; vor dem Bau gegen die R2-Grenze prüfen.
   Erledigt am 07.12.2026: `roads.pmtiles` (orbis-data, Berlin gebaut: 113 000 Wege, 1,8 MB), gelesen von `features/strassen/roadhints.ts`,
   Breite in `render/roadwidth.ts`. Lokal testen: `?roads=/devdata/roads-berlin.pmtiles` vor dem `#`. Brücken ebenso: der Brücken-Worker liest die `roads`-Kacheln mit den `brunnel`-Hinweisen (`bruecken3d/roadwidths.ts`), Deck = Fahrbahn + 1,4 m; eine Straße, die auf eine Brücke führt, weicht höchstens 1,5 m davon ab. Aus der Spurzahl geschätzte Breiten bekommen je Rand 0,5 m (Rinne, Randstreifen). Eine Linie der Kacheln wird geteilt, wo die OSM-Wege daneben ihre Breite um mehr als 1 m ändern: an der Kreuzung, wenn eine bis 12 m nah ist, sonst am Wegende (z. B. vor einer Brücke, Rathausbrücke: 10 m statt 11,3 m).
3. **Danach zeichnen:** Spurlinien aus `lanes`, Pfeile aus `turn:lanes`, Park- und Radstreifen, Haltelinien (Regeln aus osm2streets).
   Spurlinien erledigt am 07.12.2026 (`laneLines` in `render/roadwidth.ts`): Linien zwischen allen Spuren, Mittellinie zwischen
   `lanes:forward`/`backward` (Rechtsverkehr), Spurbereich neben Park- und Radstreifen; Einbahnpfeile je Spur. Ohne Aufteilung bei ungerader
   Spurzahl, oder bei Spuren unter 2,3 m, bleibt es bei der Mittellinie. Ab drei Spuren ist die Mittellinie durchgezogen (`mid: 's'`).
   Abbiegepfeile aus `turn:lanes` (`turnsBefore` in `render/roadwidth.ts`, gesetzt in `roadnet.ts`): vor jeder Kreuzung entlang einer Linie, je
   Spur, die Spurzahl aus `turn:lanes` (Abbiegestreifen öffnen sich oft erst vor der Kreuzung); hinter einem Zebrastreifen, wenn er im Weg ist.
   Pfeilform einmal für Karte und 3D (`render/roadicons.ts`, Kopie in `pro/bruecken/arrows.ts`, gleich gehalten von `ext/arrows.both.test.ts`).

Nicht empfohlen: osm2streets als Ganzes im Browser. Es braucht rohe OSM-Daten je Ausschnitt (Overpass) und würde unseren Netz- und
Höhenbau doppeln.
