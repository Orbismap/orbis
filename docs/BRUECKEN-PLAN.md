# Brücken, Tunnel und Treppen: neuer Renderer (Plan)

Stand 2026-12-02, Fassung 3 (globale Abdeckung, Fork als Grundlage). Baut auf dem Branch
`caveman/hier-beuen-wir-ein-gro-es-feature-tunnel-5a0240` (Stand `3008cf5`, nicht in `main`) auf und übernimmt, was sich bei
Parchment/Barrelman (alexwohlbruck) bewährt hat.

## 1. Wo wir stehen

Der Branch `5a0240` baut alles im Browser: Brücken aus den geladenen OFM-Kacheln (`features/bruecken3d/`), Höhen per Heuristik
(`pro/bruecken/profile.ts`), dazu Decks, Rampen, Straßen als 2.5D-Platten, Treppen und Tunnelportale (`scene.ts`, `deck.ts`, `roads.ts`) als
three.js-Netze auf der Pro-Bühne, gebaut in einem Worker.

Was dabei grundsätzlich hakt (nicht einzelne Bugs):

| Problem | Ursache |
|---|---|
| Brücken sehen je nach Kachelstand anders aus („Bridge Models Change With Tile Loading“) | Gelöst wird mit dem, was gerade geladen ist. Nachbarn, Gegenfahrbahn und Gehweg kommen je nach Reihenfolge an. |
| Jede Korrektur bringt eine neue Sonderregel (Layer-Stapel, Gehweg ±6 m, kurze Brücke als Bogen, gerade Verbindung ≤ 3 m …) | Die Höhe wird nur geraten: aus `layer` und dem, was darunter liegt. `ele`, `seamark:bridge:clearance_height`, `height` und `bridge:support` fehlen in den OFM-Kacheln. |
| Rampen und Decks kämpfen mit dem Gelände, Straßen sinken ein, Tiefen-Trick „zur Kamera ziehen“ | Das Gelände wird nie verändert. Das DGM hat Dämme, Einschnitte und Kaimauern, die nicht zum Deck passen. |
| Straßen am Boden als eigene 3D-Platten | Folge davon: Die Kartenlinien liegen schief auf dem Gelände und werden deshalb nachgebaut. Das kostet viele Dreiecke und Z-Fighting. |
| Tunnel: ein Rahmen steht auf dem Hang | Im Gelände ist kein Loch, also gibt es keine Einfahrt. |
| Treppen: 2D wie ein Fußweg; 3D frei zwischen zwei geschätzten Höhen | Keine Endhöhen aus dem Gelände oder dem Deck, kein Bezug zu `incline` und `step_count`. |

## 2. Was Parchment/Barrelman anders macht

Gelesen in `../parchment/web/src/lib/{map-decks,map-tunnels,map-terrain,map-elevation}` und
`../barrelman/src/lib/{bridge-decks,bridge-mesh,tunnel-cuts,line-elevation}`.

1. **Lösen und Zeichnen sind getrennt.** Barrelman löst jede Brücke einmal, als Ganzes, mit allen Nachbarn: `bridge_decks` in PostGIS,
   Gelände aus einer festen Zoomstufe. OSM-Höhen werden ernst genommen (`ele` mit Datum-Umrechnung, Seezeichen-Durchfahrtshöhe, `height`,
   Pylone und Widerlager). Daraus werden Netze gebacken (`.brm`) und in Z14–16-Vektorkacheln geschnitten. Der Client zeichnet nur.
2. **Das Gelände wird bearbeitet, nicht bekämpft** (`map-terrain/carve.ts`, `carver.ts`): DEM-Kacheln werden beim Laden umgeformt.
   Tunneleinschnitte werden abgesenkt, Straßenbetten auf Mittellinienhöhe aufgefüllt, Landmark-Plätze eingeebnet. Die Karte legt dann
   ihre eigenen Linien, Farben und ihren Boden richtig darüber.
3. **Tunnel = Einschnitt + Stützmauern + Stirnwand + Röhre durch den Stencil-Mund** (`tunnel-layer.ts`). Ab z15 werden die flachen Tunnel
   stummgeschaltet, aber nur bei `layer < 0`.
4. **Sauberer Übergang flach → 3D**: Flache Brücken werden stummgeschaltet, nicht ausgeblendet. So laden ihre Kacheln weiter. Die Decks
   ersetzen sie erst, wenn alle Netze des Views da sind (`cover.ts`). Labels unter Decks werden geclippt.
5. **Linien auf Decks** über den MapLibre-Fork (`line-elevation-profile`, siehe Abschnitt 3).
6. **Treppen in 2D**: gestrichelte Stufen in der Randfarbe ab z17 (`steps-layers.ts`).

## 3. Der MapLibre-Fork: was er bringt

`github:alexwohlbruck/maplibre-gl-js#v6.20.0-transit.1-terrain.2`. Er basiert auf Upstream 6.20; wir nutzen `^6.17`, die API ist also
dieselbe. Jede Änderung ist in `FORK.md` beschrieben.

| Funktion | Was sie tut | Nutzen für uns | Ohne Fork |
|---|---|---|---|
| **Linien-Höhenprofile** (`line-elevation-profile`, `line-depth-occlusion-factor`, `line-pitch-alignment`) | Eine Linienebene bekommt je Feature eine Höhenkurve. Sie wird dann als echte 3D-Linie gezeichnet statt aufs Gelände gelegt, mit Tiefentest gegen Gebäude und eigene Ebenen. Tunnelstücke laufen in einem eigenen Pass unter dem Gelände. | **Groß.** Fahrbahn, Markierungen, Radwege, Navi-Route und ÖPNV liegen auf Decks und in Tunneln. Unsere 3D-Platten für Straßen und Markierungen könnten wegfallen; die Bühne baut nur noch Platte, Brüstung, Pfeiler und Wände. | Alles selbst als Netz auf der Bühne nachbauen, wie heute. |
| **Symbol-Höhe** (`symbol-elevation-profile`, `symbol-height-anchor` je Feature) | Labels und Icons sitzen auf ihrer Höhe. | Straßennamen und Haltestellen auf Brücken. | Labels über Decks ausblenden. |
| **Stummschalten und Symbol-Clip** (`setLayerMuted`, `setSymbolClip`) | Eine Ebene ohne Neuladen verstecken; Labels innerhalb eines Polygons weglassen. | Flache Brücken und Tunnel sauber ausblenden, Labels unter Decks weg. | Deckkraft-Expression (geht, aber jede Änderung baut die Ebene neu). |
| **Tiefenbereich für eigene Ebenen** (`depthRangeFor3D`, ganzer Bereich unter Gelände) | Eigene 3D-Ebenen teilen den Tiefenpuffer sauber mit Gebäuden und Gelände. | Weniger Z-Fighting zwischen Deck, Gelände und Gebäuden. | Die Bühne behält den Tiefen-Zug zur Kamera. |
| **Terrain-Worker** | DEM-Kacheln werden in einem eigenen Worker dekodiert. | Gelände formen (Phase 3) ohne Ruckeln. | Formen im `orbis-dem://`-Protokoll, also ohnehin im Worker. |
| **Gebäude-Bodenhöhe** | Ein Gebäude steht auf dem tiefsten Punkt unter seinem Grundriss, gleich über Kachelgrenzen. | Gebäude schweben nicht am Hang. | Wie heute. |
| **Schatten** (`setShading`: Sonnenschatten, Bodenverdunkelung, Lampenlicht, auch für eigene Modelle) | Licht und Schatten in der Engine. | Decks werfen Schatten auf Straße und Wasser. Überschneidet sich mit dem Branch `3d-renderer-lighting-shadows`. | Eigene Schatten auf der Bühne. |
| Rest (variable `line-offset`, Kachel-Einblendung, Horizont-Ausblendung, Dunst, Leistung bei Labels und Masken) | ÖPNV-Bänder, Optik, Tempo. | Nett, nicht für Brücken. | — |

**Kosten und Risiko:**
- Ein einzelner Betreuer. Upstream wird von Hand nachgezogen (zuletzt 6.19 → 6.20).
- `dist/` ist eingecheckt: Wir installieren einen Git-Tag, ohne eigenen Build und ohne npm-Release.
- Die eigenen Style-Eigenschaften fehlen in den Typen; die Versionen von `@maplibre/maplibre-gl-style-spec` müssen passen.
- Jedes Upstream-Update hängt am Fork.
- Lizenz: BSD wie Upstream, unproblematisch.

**Entscheidung (2026-12-02): Der Fork ist die Grundlage** ([Orbismap/orbis#114](https://github.com/Orbismap/orbis/pull/114)).
Getestet mit einer Linie an der Spree (`line-elevation-profile`): Sie schwebte 10 m über dem Gelände und lief 9 m darunter. Karten,
Navigation, Wetter, Bus & Bahn, Find und die 3D-Gebäude liefen unverändert. Tests und Build sind grün; das MapLibre-Bundle ist 83 KB
größer. Updates von MapLibre kommen ab jetzt über neue Fork-Tags.

## 4. Grundentscheidung: global, ohne großen Server

Gewünscht ist weltweite Abdeckung. Gezählt per taginfo (2026-12-02):

| | OSM-Wege |
|---|---|
| `bridge=yes` / `viaduct` | 7,19 Mio / 0,11 Mio |
| `tunnel=yes` (inkl. Durchlässe) | 1,30 Mio |
| `highway=steps` | 2,17 Mio |
| `man_made=bridge` (Umrisse) | 0,34 Mio |
| `bridge:structure` | 0,17 Mio |
| `step_count` | 0,52 Mio |
| `seamark:bridge:clearance_height` | 6 500 |

**Speicher ist nicht das Problem, Rechnen ist es.** Gelöste Profile für etwa 10 Mio Wege wären grob 0,5–1 GB. Das passt in R2, ist aber
eng neben dem Rest. Netze wie bei Barrelman wären ein Vielfaches. Teuer ist das Lösen: Dafür braucht es das Gelände unter jeder Brücke
weltweit, also Millionen Mapterhorn-Kacheln in z14 und Hunderte GB Download pro Lauf. Das schaffen weder der Mac noch GitHub Actions
regelmäßig.

**Gelände steckt nicht in den Geofabrik-Extrakten.** Die PBF-Dateien, die der `osm-tiles`-Workflow lädt, enthalten nur Vektordaten
und höchstens `ele`-Tags an einzelnen Knoten. Das DGM kommt von Mapterhorn (`src/map/dem-protocol.ts`): weltweit bis z12 (Copernicus,
30 m), z13–16 nur, wo es Lidar gibt. Grob geschätzt, ungeprüft:

| Gebiet | Kacheln unter Brücken | Download |
|---|---|---|
| Lidar-Gebiete (Europa, USA …) | etwa 1–2 Mio in z14, je etwa 70–100 KB (gemessen an `/Users/malte/osm/dem-cache`) | etwa 100–200 GB |
| Rest | z12 genügt; ein Bruchteil davon | etwa 20 GB |

Das Gelände wird nur gelesen, nicht gespeichert: Es muss durch den Lauf, nicht nach R2. Vorbedingung: Mapterhorn erlaubt das. Ein
Massenabruf über `tiles.mapterhorn.com` geht nicht ungefragt; zuerst prüfen, ob es Bulk-Downloads (PMTiles je Region) gibt.

**Entscheidung (2026-12-02): global vorbacken ist das Ziel.** Phase 1 wird zur Brücke dorthin: Derselbe Löser läuft zuerst
deterministisch im Client und später unverändert im Backjob. Wo noch nichts gebacken ist, rechnet der Client.

Bis dahin gilt:

- **Lösen im Client, aber deterministisch.** Der Client hat das Gelände ohnehin, aber nur dort, wo jemand hinschaut. Das ist
  die einzige Variante, die weltweit nichts kostet. Barrelmans eigentlicher Vorteil ist nicht der Server, sondern **feste Eingaben**: ganze
  Brücke, alle Nachbarn, eine Zoomstufe. Das können wir im Client auch.
- **Global gebacken wird nur, was dem Client fehlt und klein ist**: die OSM-Angaben, die nicht in den OFM-Kacheln stehen
  (`brunnel-hints.pmtiles`, siehe Phase 2). Der Workflow `osm-tiles` in `orbis-data` verarbeitet schon alle Kontinente von Geofabrik;
  dort hängt sich ein Filter dran, ohne Gelände. Grob geschätzt einige 10 MB weltweit.
- **Netze und Gelände-Formung** entstehen im Client aus den gelösten Profilen.

## 5. Phasen

### Phase 0: Messbar machen (klein, zuerst)
- Feste Testorte mit Kamera-URL: Liebknechtbrücke, Schloßbrücke, Birkholzer Allee, eine Autobahn-Kreuzung (gestapelte Decks), ein
  Straßentunnel mit Portal am Hang, eine Treppe auf einen Damm, eine Fußgängerbrücke mit Treppe, eine Hängebrücke (SF/Köhlbrand). Dazu
  ein Ort außerhalb Europas (Tokio-Hochstraßen, Chongqing).
- Determinismus-Test: dieselbe Szene zweimal mit anderer Kachel-Reihenfolge und anderer Kamera bauen, der Hash der Netze muss gleich sein.
  Heute schlägt er fehl, und genau das ist die Messlatte.
- Entscheiden, ob `5a0240` als Zwischenstand nach `main` darf (hinter Pro und Ebene aus) oder erst mit Phase 1.

### Phase 0b: Fork ausprobieren ✓ (erledigt 2026-12-02, #114)
- Eigener Branch: `maplibre-gl` auf den Fork-Tag setzen, Build, alle Apps durchklicken (Karten, Navi, Wetter, Bus & Bahn, Find).
- Eine Brücke von Hand mit `line-elevation-profile` zeichnen: Fahrbahn und Markierung auf Deckhöhe.
- Ergebnis: geht/geht nicht, Bundle-Größe, Bildrate.

### Phase 1: Deterministisch lösen (Client)
- **Lösen nach Brückengruppe, nicht nach View.** Eine Gruppe sind alle Brücken- und Rampenstücke, die zusammenhängen, samt Gegenfahrbahn
  und Gehwegen daneben. Gelöst wird sie erst, wenn ihre Z14-Kacheln **vollständig** da sind: ihr ganzer Rahmen plus Rand, unabhängig
  vom View. `tiles.ts` kann das schon zum Teil; dazu gehört ein festes „fertig“.
- Feste Reihenfolge: Stücke nach Way-Geometrie-Schlüssel sortieren, nie nach Ankunft.
- Ergebnis je Gruppe im Speicher und in IndexedDB cachen, Schlüssel = Hash aus Geometrie, Hinweisen und Löser-Version. Dieselbe Brücke
  wird nie zweimal anders gelöst, und beim nächsten Besuch steht sie sofort.
- Eine neu geladene Kachel löst nur Gruppen neu, deren Rahmen sie berührt und die noch nicht fertig waren.
- Löser (`profile.ts`) aufräumen: Die Sonderregeln aus `scene.ts` werden zu einer geordneten Liste von Vorgaben, Schritt 1 schlägt
  Schritt 2:
  1. OSM-Hinweise (Phase 2);
  2. Anschluss an Boden oder anderes Deck;
  3. Freihaltung über Straße, Bahn, Wasser;
  4. Steigungsgrenze;
  5. Glättung.

### Phase 2: Globale Hinweis-Kacheln ✓ (erledigt 2026-12-03: Daten in `orbis-data`, Pull Request „brunnel“, Orbismap/data#49; Auswertung in der App)
- Aus jedem Kontinent-PBF nur Wege mit Angaben, die OFM nicht hat. Die Datei heißt `brunnel.pmtiles` (Bucket `orbis-osm`, datiert wie die
  anderen, Name in `meta.json`), nur Z14, drei Ebenen:
  - `bridge_lines`: `structure`, `clearance`, `clearance_closed` (Durchfahrtshöhe für Schiffe), `layer`, `kind`;
  - `bridge_areas`: der Umriss (`man_made=bridge`) mit `height`, `structure`, `support`, `layer`, `osm`/`id`;
  - `steps`: `step_count`, `incline` (zur Richtung der Linie), `handrail`, `ramp`, `layer`.
- In der App (`features/bruecken3d/hints.ts`, `hint-match.ts`, `hint-attach.ts`, `step-hints.ts`):
  - **Laden**: dieselben Z14-Kacheln wie der Brückenscan. Eine Kachel zählt erst als da, wenn auch ihre Hinweiskachel geladen oder als
    fehlend bekannt ist; so hängt nichts von der Ankunftsreihenfolge ab. Gibt es die Datei nicht (kein Eintrag in `meta.json`, 404, kein Netz),
    wird das einmal festgestellt und alles läuft wie vorher, ohne neue Anfragen. Zum Testen: `?brunnel=<url>`, nur im Entwicklungsbuild.
  - **Zuordnen** (OFM hat keine Way-IDs, also nach Geometrie in Metern): ein Stück gehört zum Umriss, wenn mindestens 60 % seiner Länge im um
    2 m erweiterten Umriss liegen (gleiche `layer` bevorzugt); zum Brückenweg bei höchstens 3 m mittlerem Abstand und 60 % Überlappung des
    kürzeren (gleiche `layer`); eine Treppe ebenso, mit Richtung (läuft die OFM-Linie gegen den Hinweis, wird `incline` gedreht). Ein Umriss, der
    am Kachelrand weitergeht, wird über die Nachbarkacheln zusammengesetzt, bis er zu Ende ist; die Kacheln, auf denen er steht, gehören zur
    Gruppe. Stücke unter einem Umriss sind eine Gruppe.
  - **Löser** (`pro/bruecken/`): Hinweise sind Regel 1 und schlagen die Schätzungen. Umriss: Breite aus dem Umriss quer zum Stück (je Seite 1 bis
    30 m). `height`: weiche Zielhöhe über dem Boden unter der Mitte (Widerlager und Steigung gelten weiter). `clearance`: Unterkante mindestens
    Boden/Wasser plus Durchfahrtshöhe in der Mitte, auch wo ein Widerlager nicht so hoch stünde. Treppen: `incline` bestimmt das obere Ende (das
    Gelände gewinnt ab 2 m Widerspruch), `step_count` die Stufenzahl, `handrail` Geländer, `ramp` einen Rampenstreifen. `structure` und `support`
    werden nur durchgereicht (Phase 5). Die Schlüssel der Gruppen enthalten die Hinweise; `SOLVER_VERSION` ist 2.
- Nicht gemacht: `ele` auf Brückenknoten (Höhen über NN brauchen die GEOID-Umrechnung, später); Tunnelportale und `layer`/`level` von Tunneln
  (kommen mit Phase 3/4, dort entsteht der Tunnelmund); Treppen ohne Tags (siehe Entscheidung 3).
- `ele`-Datum: vorerst wie Barrelman ohne Umrechnung außerhalb der USA (Fehler unter 1 m); später die GEOID-Korrektur.
- Speichergrenzen beachten: ein Prozess, feste Blöcke, Wächter.

### Phase 3: Gelände formen (`orbis-dem://`)
- Das Protokoll (`src/map/dem-protocol.ts`) formt eine DEM-Kachel, bevor es sie zurückgibt. Die Formen kommen aus Phase 1, in fester
  Reihenfolge:
  1. Straßenbetten auffüllen, nur nach oben;
  2. Brückenenden auf Widerlagerhöhe einebnen;
  3. Tunneleinschnitte absenken;
  4. kurze Formstelle an Treppen.
- Nach Position formen, nicht nach Pixel: Nachbarkacheln und Zoomstufen stimmen an den Nähten überein.
- Zeitfrage: Eine Kachel kann kommen, bevor ihre Gruppen gelöst sind. Vorschlag:
  - höchstens etwa 150 ms warten, sonst ungeformt zurückgeben;
  - nach dem Lösen die betroffenen Kacheln neu anfordern (gezielt, nicht die ganze Quelle);
  - zweiter Besuch: aus dem Cache von Phase 1 sofort geformt.

  Parchment formt bereits geladene Kacheln direkt im Speicher um; das geht nur über MapLibre-Interna und bleibt Plan B.
- Danach fallen weg: 2.5D-Platten für Straßen am Boden, Tiefen-Zug zur Kamera, „Gehweg auf Straßenhöhe ziehen“.
- Nur mit Pro und aktiver Ebene. Ohne die Ebene läuft die normale DEM-Kachel (Cache-Schlüssel trennen).

### Phase 4: Renderer (mit dem Fork)
Aufteilung: **Was eine Linie ist, zeichnet MapLibre; was Volumen hat, zeichnet die Bühne.**

- **Fahrbahn, Markierungen, Gehwege, Radwege auf Brücken** sind die vorhandenen Ebenen von `strassenmarkierungen`, mit
  `line-elevation-profile`. Das Profil kommt aus Phase 1 als Feature-Eigenschaft `elevation`, absolut (Höhe über NN, wie das DGM):
  - die Rampen davor als Teil desselben Profils, damit es keine Sprünge gibt;
  - am Boden kein Profil: Die Linie liegt dann auf dem (geformten) Gelände.

  Damit fallen in `roads.ts` weg: die Straßenplatten am Boden, die Markierungen auf den Decks, die Rampen-Fahrbahn.
- **Die Bühne baut nur noch Volumen** (`deck.ts`): Deckplatte unter der Fahrbahn, Brüstung, Pfeiler, Widerlager, Rampenwände;
  Tunnel-Stützmauern und Stirnwand; Treppenstufen. Sie zeichnet mit `depthRangeFor3D` im selben Tiefenbereich wie Gebäude und Linien.
  Der Tiefen-Zug zur Kamera entfällt. Die Fahrbahnlinie liegt 2 m näher zur Kamera auf der Platte, das macht der Fork selbst.
- **Übergang**: Flache Brückenlinien ohne Profil werden mit `setLayerMuted` stummgeschaltet (laden weiter), sobald die Gruppen des
  Views fertig sind (Logik wie `cover.ts`). Brückenlabels bekommen `symbol-elevation-profile` und stehen auf dem Deck, statt
  ausgeblendet zu werden.
- **Tunnel**:
  - Die Einfahrt ist das geformte Gelände (Phase 3).
  - Die Fahrbahn läuft mit einem Profil unter die Erde. Der Unterirdisch-Pass des Forks zeichnet sie dort, mit
    `line-depth-occlusion-factor` gedimmt statt verdeckt.
  - Die Bühne stellt Stützmauern, Stirnwand und die dunkle Röhre (Stencil-Mund wie Parchment).
  - Flache Tunnel bleiben unter z15; darüber werden sie bei `layer < 0` stummgeschaltet.
- **Treppen**:
  - 2D für alle (auch ohne Pro): Stufen-Strichel-Layer ab z17 in der Randfarbe.
  - 3D: Die Strichel bekommen das Profil der Treppe; die Bühne baut die Stufenkörper und das Geländer (`handrail=*`).
- **Später** (gleiches Werkzeug): Navi-Route und ÖPNV-Linien auf Brücken und in Tunneln, Schatten der Decks über `setShading`
  (mit dem Branch `3d-renderer-lighting-shadows` abstimmen).

### Phase 5: Aussehen
- Bauform nach `bridge:structure`: Bogen, Fachwerk, Hänge-/Schrägseilbrücke mit Pylonen aus `bridge:support=pylon`.
- Schatten (Fork oder eigener Branch `3d-renderer-lighting-shadows`), Materialien, Flussufer unter kurzen Brücken.

## 6. Reihenfolge und Aufwand

| Schritt | Aufwand | Effekt |
|---|---|---|
| Treppen-Striche 2D | klein | sofort sichtbar, weltweit, unabhängig von allem |
| Phase 0 und 0b | klein | Fortschritt messbar; Fork-Entscheidung möglich |
| Phase 1 (deterministisch lösen) | mittel | stabile Brücken weltweit, weniger Sonderregeln |
| Phase 2 (Hinweis-Kacheln) ✓ | mittel | echte Höhen, wo OSM sie kennt |
| Phase 3 (Gelände formen) | mittel | Rampen, Einschnitte und Straßen am Boden passen |
| Phase 4 (Renderer mit Fork, Tunnel-Mund) | mittel | Linien auf Decks und in Tunneln, deutlich weniger Dreiecke |
| Phase 5 | offen | Optik |

## 7. Offene Entscheidungen
1. ~~`5a0240` jetzt mergen?~~ Ja: gemergt hinter der Option „3D-Brücken, Treppen und Tunnel (Beta)“ der Ebene Straßen & Brücken, standardmäßig aus.
2. ~~Fork?~~ Ja, Grundlage (#114). Die Bühne zeichnet nur noch Volumen, Linien kommen von MapLibre.
3. ~~Hinweis-Kacheln: mit allen Treppen, oder nur mit getaggten (`step_count`/`handrail`)?~~ Nur Treppen mit Tags: Die Basiskarte kennt alle Treppen schon (OFM, 2D und 3D); die Hinweise ergänzen nur, was dort fehlt.
