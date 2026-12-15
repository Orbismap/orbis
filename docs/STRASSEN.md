# Straßen und Brücken: ein Netz, zwei Ansichten

Es gibt **ein** Straßennetz (`RoadNet`, `src/render/roadnet.ts`, gebaut im Worker). Alles, was über eine Straße bekannt ist, fließt dort hinein, nie in eine eigene Ebene.

```
OpenFreeMap-Kacheln ─┐
roads.pmtiles        ├─> buildRoadNet ─> withSurvey ─> RoadNet ─┬─> flache Karte (layers/verkehr/strassenmarkierungen.ts)
strassen/berlin-2014 ┘   (Breiten,       (Vermessung            └─> 3D-Bühne mit Orbis Pro (pro/bruecken/scene.ts, buildStreets3d)
                          Spuren, Pfeile)  statt Schätzung)
```

## Wer zeichnet was

| | ohne Pro | mit Pro |
|---|---|---|
| Straßen, Markierungen, Wege, Treppen am Boden | flache Karte | Bühne |
| Straßen auf Brücken | flache Karte | Bühne |
| Pfeiler, Platten, Rampen, Portale | nichts | Bühne |
| Straßen im Tunnel | flache Karte | Karte, auf der Linie der Bühne (`deck-twin.ts`) |
| Namen auf Brücken | Basiskarte | Karte, auf der Linie der Bühne (`deck-twin.ts`) |

Die flachen Straßen weichen genau dann, wenn die Bühne ihre gebaut hat (`roadsChannel.presented`). Die flache Ansicht bleibt, weil sie ohne three.js auskommt und
`src/pro` ein Zusatz ist, der fehlen darf.

## Vermessung (`src/render/roadsurvey.ts`)

- Innerhalb einer vermessenen Fahrbahn (`areas`) ersetzen ihre Linien, Pfeile, Zebrastreifen und Sperrflächen das Geschätzte, auch die geschätzte Breite.
- Die Befahrung kennt keine Ebenen. An Brücken und in Tunneln gilt deshalb weiter das Netz, außer wo über dem Tunnel eine Straße am Boden liegt.
- Einbahnpfeile bleiben, wo im Umkreis von 40 m kein Pfeil gemalt ist.
- Linienarten stehen in `render/roadmarks.ts`, gleich in `pro/bruecken/deck.ts` (`ext/arrows.both.test.ts`).
- Kosten: rund 85 ms im Worker an der Warschauer Brücke (1 956 Straßenstücke, 164 Flächen; Mac).

## Kacheln bauen

```
node tools/markings/download.mjs --out <Ordner>
node tools/markings/build.mjs --in <Ordner>
```

Ergebnis `devdata/markings/berlin.pmtiles` (10,9 MB, nur Zoom 14). Ansehen mit `?markings=/devdata/markings/berlin.pmtiles` vor dem `#`. Im Betrieb liest die App
`strassen/berlin-2014.pmtiles` aus dem Bucket `orbis-osm` (fester Pfad, nicht in `meta.json`: die schreibt der monatliche Planet-Lauf neu). Hochladen mit
`wrangler r2 object put orbis-osm/strassen/berlin-2014.pmtiles --file devdata/markings/berlin.pmtiles --remote`; nach einer Änderung einen neuen Namen nehmen
(CDN-Cache 24 h). Fehlt die Datei, ist alles wie ohne Vermessung. Quelle: Straßenbefahrung Berlin 2014 bis 2016 (dl-de/zero-2.0), ohne Mitte.

Eine weitere Stadt braucht nur Kacheln mit denselben Schichten: `area`, `mark` (`k`), `arrow` (`k`, `rot`), `stripe`.

## Bekannt

- Straßenbahngleise auf Brücken baut die Bühne als Schotterbett und deckt damit die Fahrbahn zu (Warschauer Brücke).
