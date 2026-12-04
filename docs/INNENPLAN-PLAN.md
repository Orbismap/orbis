# Innenpläne: Gebäude und Bahnhöfe in 3D (Plan, Fassung 2)

Stand 2026-12-03. Vorbild: Barrelman (`import/create-indoor-views.sql`, Stand `68f2088b`) und Parchment
(`web/src/lib/map-style/indoor-layers.ts`, `lib/indoor/`, `services/map/indoor*.ts`).

Fassung 2 ersetzt die aufwendige erste Fassung (Geometrie vorberechnen, Treppen in three.js).

## 1. Ziel

Wer auf einen Bahnhof, ein Einkaufszentrum oder ein Terminal zoomt, sieht das Innere in 3D: Boden, Wände mit
Türöffnungen, farbige Räume, Etagenwähler und Treppen mit echten Stufen. Weltweit, wo OSM die Daten hat.

## 2. Der Kern

**Dünne Daten, Geometrie im Browser, alles als MapLibre-Extrusion.**

```
OSM-Auszug ─ osmium filtern ─ Gebäude zuordnen ─ tippecanoe ─> indoor.pmtiles   (orbis-data)
indoor.pmtiles ─ Worker: Ebenen, Komplexe, Wände, Stufen ─> GeoJSON ─> fill-extrusion   (orbis-map)
```

- **Vereinigen im Browser, ohne neue Abhängigkeit.** Jede Raumkante wird ein Viereck; je Ebene werden Wände und Böden
  mit dem schon vorhandenen `polygon-clipping` vereinigt, Türen ausgeschnitten, das Ergebnis zwischengespeichert.
  (Der erste Versuch ohne Vereinigen war an Ecken und Außenwänden nicht sauber genug.)
- **Stufen sind Extrusionen.** Jede Stufe ist ein Rechteck mit `fill-extrusion-base` und `-height`. Kein three.js, keine
  Pro-Bühne, derselbe Tiefenpuffer und dasselbe Licht wie bei den Räumen. Für alle sichtbar.
- **Handläufe** sind schräge Linien mit `line-elevation-profile` aus dem Fork (nutzen wir schon auf den Brücken).
- **Eine Stelle für die Logik.** Maße, Farben und Regeln ändern sich ohne neuen Welt-Build.

## 3. Verworfene Wege

| Weg | Warum nicht |
|---|---|
| Fertige Kacheln von [indoorequal.org](https://indoorequal.com/) (kostenloser Schlüssel) | Treppen nur mit `level` und `conveying`: ohne `incline`, `step_count`, `width` keine echten Stufen. Keine Tür-Ebene, keine Gebäudezuordnung, im Kern ein Betreuer. Selbst erzeugen braucht Postgres. |
| Barrelman selbst betreiben | Braucht einen PostGIS-Server, wir liefern statisch aus R2. |
| Overpass zur Laufzeit | Rate-Limit, langsam. Taugt nur für Versuche. |
| Geometrie in Node vorberechnen (Fassung 1) | Braucht Puffern und Vereinigen ohne PostGIS: größtes Risiko, und jede Änderung heißt Welt-Build. |
| Treppen in three.js (Fassung 1) | Eigener Netzbau, nur mit Pro, Tiefenkonflikte mit den Extrusionen. |

## 4. Messungen (Berlin, `berlin-261116.osm.pbf`)

| | |
|---|---|
| `indoor.pmtiles` aus allen Innenobjekten, nur Zoom 15, ungeschnitten, alle Tags | **2,9 MB**, 863 Kacheln (ohne Gebäudeumrisse) |
| Treppen im Innenraum | 2.596 |
| Stufen darin (aus `step_count`, sonst geschätzt) | rund 69.000, über die ganze Stadt |
| Innentreppen mit `incline` und mehreren Ebenen | 82 % (Hessen 92 %) |
| mit `step_count` / `width` | 42 % / 14 % |
| Räume mit mindestens einer Tür als Eckpunkt | rund 17 % |
| Komplexe (angenähert), davon ab 20 Flächen | 87 / 34 |

Ein Bahnhof braucht damit wenige tausend Stufen, das ist für MapLibre wenig. Weltweit schätzungsweise unter 1 GB
(nicht gemessen; vor dem Welt-Lauf an Europa prüfen, R2 über 10 GB kostet Geld).

## 5. Aufbau

### Daten (`orbis-data`)

Neuer Satz `indoor` neben den Punktdaten in `collectors/osm-tiles.mjs` (gleiche Regionen-Matrix, gleicher Workflow):

- Filter: `nwr/indoor`, `nwr/level`, `nwr/repeat_on`, `w/highway=steps`, Türknoten.
- Gebäudeumrisse, in denen Innenräume liegen, mitnehmen (Punkt-in-Polygon, zweiter Durchlauf, blockweise).
- `tippecanoe -Z15 -z15 --no-clipping --no-line-simplification`: Objekte bleiben ganz, sonst entstünden Wände an
  Kachelgrenzen. Der Client entfernt Doppelte über die OSM-ID.
- Flächen kommen aus `osmium export` doppelt (Linie und Polygon): nur eine behalten.

### Client (`orbis-map`)

- `src/features/indoor/` (rein, getestet, im Worker): `levels`, `venues` (Nachbarschaft rund 25 m, ab 3 Flächen),
  `walls`, `stairs`, `state` (Fokus, Etage).
- `src/layers/infrastruktur/innenplaene.ts`: liest die Kacheln um die Bildmitte direkt über `pmtiles`, übergibt sie dem
  Worker, setzt GeoJSON-Quellen. Stufenquelle ohne Vereinfachung (`tolerance: 0`).
- Maße: Boden 0,3 m, Räume 0,4 m, Aufzug 2,4 m, Wände 3,5 m (0,6 m innen, 1,0 m außen), Geschoss 3,2 m,
  Setzstufe 0,17 m, Treppenbreite 1,5 m, Rolltreppe 1,0 m, Tür 0,9 m.
- Boden: Gebäudeumriss ab Ebene 0, darunter die Raumflächen.
- Gebäude des Komplexes ausblenden über den vorhandenen Ausschnitt in `map/landmark-buildings.ts`.

## 6. Grenzen

- Extrusionen können **nicht unter den Boden**. Die gewählte Etage liegt auf Geländehöhe; Treppen nach unten bleiben
  flache Linien, Treppen nach oben sind 3D. (Parchment macht es genauso.)
- Treppen haben eine **gestufte Unterseite**, Rolltreppen keine glatte schräge Brüstung.
- Mit Gelände stellt MapLibre jede Extrusion einzeln auf ihre Höhe: Der Komplex muss eingeebnet werden.
- Nur wenige Räume haben erfasste Türen, viele bleiben ringsum geschlossen. Barrelman hat dasselbe Problem.
- Das Vereinigen kostet am Berliner Hbf je Ebene 24 bis 200 ms (Node, nicht am Handy gemessen).

## 7. Phasen

Jede Phase ist ein PR gegen `main`.

1. **Versuch an Berlin Hbf.** Fester Auszug aus der lokalen PBF als Testdatei, `walls` und `stairs`, Anzeige hinter
   einem Entwickler-Schalter. Kein Eingriff in `orbis-data`. **Abnahme durch Ansehen:** Wandecken, Stufen, Handläufe,
   Tempo am Handy. Reicht die Optik nicht, wird hier neu entschieden (nur Treppen als three.js-Netz in Pro).
2. **Ebene `innenplaene`.** `indoor.pmtiles` in `orbis-data` (erst Europa), Komplexe, Etagenwähler, Farben,
   Beschriftungen, Gebäude ausblenden.
3. **Abrunden.** Gelände einebnen (`map/dem-shaping.ts`, aus der Basis nutzbar machen), Kelleransicht, Flughafen-Ebene
   umstellen (alter Innenteil, `data/parsers/indoor.ts`, `build-indoor.mjs` entfallen), Welt-Build.

Danach nach Bedarf: Etagen auseinandergezogen (mit Extrusionen nur ein anderer `base`-Wert), Navigation innen.

### Stand Phase 2 (2026-12-04)

- Daten: `collectors/indoor.mjs` in `orbis-data`, eigener Job, vorerst Europa, optional. Berlin: 3,4 MB, 69.429 Objekte;
  das App-Modell aus den Kacheln entspricht am Hbf dem aus dem Testauszug. Europa und der Workflow sind noch nicht gelaufen.
- App: Ebene `innenplaene` (ab Zoom 16). Gezeigt wird **ein** Komplex, der unter der Bildmitte (höchstens 80 m daneben);
  er wird in Nachbarkacheln verfolgt (höchstens 36). Lesen und Bauen im Worker (`features/indoor/indoor.worker.ts`).
- Die Entwicklervorschau `?innen` ist entfallen.
- Lokal testen: `indoor.pmtiles` nach `devdata/indoor.pmtiles` (nicht eingecheckt), dann
  `VITE_INDOOR_URL=/devdata/indoor.pmtiles pnpm dev`.
- Offen: Ansehen im Browser und am Handy, Veröffentlichen der Datei in R2.

## 8. Fehler im heutigen Stand

Werden mit Phase 3 durch Ersetzen erledigt: `level=0;1` zählt nur die erste Ebene; `-0.5` wird zu `-0`
(`data/parsers/indoor.ts`); Startebene ist die unterste (`layers/verkehr/flughafen.ts`).
