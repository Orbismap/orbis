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
3. **Tunnel = Einschnitt + Stirnwand + Röhre durch den Stencil-Mund** (`tunnel-layer.ts`). Ab z15 werden die flachen Tunnel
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

### Phase 3: Gelände formen (`orbis-dem://`) ✓ (erledigt 2026-12-03, im Client; noch nicht im Browser gesehen)
Solange „3D-Brücken, Treppen und Tunnel“ an ist (Pro), liest die Karte ihr Gelände von `orbis-dem-shaped://{z}/{x}/{y}?v=<Formversion>`. Dieses Protokoll holt dieselbe
Rohkachel wie `orbis-dem://` und formt sie, bevor MapLibre sie bekommt. Aus ist die Option oder Pro, gilt die alte URL und der alte Weg, Byte für Byte.

- **Wer was macht.**
  - `pro/bruecken/shapes.ts` baut aus dem Ergebnis eines Laufs (`buildScene`) Formen als reine Daten (Zahlenfelder, Vertrag in `ext/types.ts`: `ShapeGroup`). Jede Sache (Brückengruppe `b:`, Tunnelportal `t:`, Treppe `s:`) liegt in Metern um einen eigenen Anker, auf Zentimeter gerundet; ihr `sig` ist ein Hash der Formen. Dieselbe Brücke gibt damit denselben Hash, in welchem Rahmen und in welcher Reihenfolge auch gelöst wurde.
  - `map/shape-dem.ts` wendet Formen auf ein Höhenfeld an (`shapeTile`; `shapedAt` für einen Punkt). `map/terrarium.ts`: Terrarium ⇄ Float32, verlustfrei. `map/dem-shape-image.ts`: Kachel → Höhen → Formen → PNG; nur geänderte Pixel werden neu kodiert, die anderen behalten ihre Bytes. Das läuft im Worker `map/dem-shape.worker.ts`.
  - `map/dem-shaping.ts` ist die Gegenseite: Formen-Speicher (neueste zuletzt, höchstens 800), Warten, Nachladen, Umschalten der Quellen. Pro erreicht es nur über den Vertrag `ExtensionHost.terrainShaping` (`claim`, `expect`, `set`); `BrueckenPart` hält den Anspruch, solange es aktiv ist.
- **Formen**, in fester Reihenfolge (Gruppen nach `id` sortiert, also unabhängig von der Ankunft):
  1. *Straßenbett* (`bed`): Gelände nur nach oben auf die Rampe (Straßenfläche der Rampe bzw. der Verbindung zwischen zwei Decks) über Straßenbreite + 0,6 m, dann Böschung 1 : 2, höchstens 8 m breit. Nichts hinter dem Anfang (am Deckende): Gelände unter der Brücke bleibt. Löcher, die viel tiefer liegen als das vom Löser gelesene Gelände unter der Straße (Fluss neben der Rampe), werden nicht aufgefüllt (Toleranz 2 m über der Rampenhöhe). Verbindungen, die in der Luft laufen (Höhe über Boden > 3,5 m), bekommen kein Bett.
  2. *Platz am Brückenende* (`pad`): an jedem Ende, das am Boden aufliegt (und nicht von Treppen erreicht wird), ein ebenes Rechteck (Deckbreite + 2 m, 6 m lang, hinter dem Ende weg vom Deck) auf Höhe der Deckoberfläche, Auffüllen oder Abtragen. Außen fällt es als Böschung 1 : 2 (auffüllen) bzw. 1 : 1,5 (abtragen) bis 14 m ab; unter dem Deck klingt es binnen 1,5 m aus. Gelände, das viel weiter vom Wert unter dem Ende abweicht (Fluss darunter, Hügel darüber), bleibt.
  3. *Tunneleinschnitt* (`cut`): vom Portal 60 m nach außen (gerade Verlängerung), nur nach unten auf die Straßenhöhe (am Portal der tiefste Wert des Geländes 6 bis 18 m davor, 12 m eben, dann höchstens 6 % Steigung oder dem Gelände folgend), Seiten 1 : 1,5 bis 24 m. Hinter dem Portal nichts: das Gelände über der Röhre bleibt. Das Portal der Bühne steht jetzt auf der Straßenhöhe des Einschnitts statt auf dem Gelände am Portal.
  4. *Treppenenden* (`stairs`): an jedem Ende, das auf dem Boden endet (nicht an einem Deck), ein 3 m langer ebener Absatz auf der Höhe, die die Treppe dort hat (Boden oder Rampe), 5 m Böschung.
- **Nach Position, nicht nach Pixel.** Jedes Pixel wird an Länge/Breite seiner Mitte gemessen (Meter um den Anker jeder Gruppe). Gleiche Orte ergeben so auf Nachbarkacheln und in jeder Zoomstufe dieselbe Form (getestet).
- **Zoomstufen: ab z14.** Der Löser liest sein Gelände in z14 (etwa 3 m je Pixel in Berlin), Brücken werden erst ab Zoom 14,5 gebaut, und eine Straße ist 6 bis 10 m breit: In z13 ist ein Pixel 6 m (Berlin) bis 9,5 m (Äquator) groß: Ein Bett wäre ein bis zwei Pixel breit und Zufall. Kacheln unter z14 gehen unverändert hindurch, Nähte zu ihnen sind klein (die Formen sind Dezimeter bis wenige Meter hoch und laufen aus).
- **Zeitfrage.**
  - Pro meldet die Räume, für die gerade gelöst wird (`expect`, Kästen um die Brückenlinien, bei jeder neuen Eingabe). Eine Kachel in so einem Raum wartet höchstens 150 ms (`WAIT_MS`, parallel zum Laden der Rohkachel) und geht sonst ungeformt hinaus.
  - Kommt ein Lauf (`set`, nicht bei fehlendem Gelände: dann auch kein Cache), werden die schon ausgelieferten Kacheln neu angefordert, die von einer neuen oder geänderten Gruppe berührt werden und sie noch nicht hatten (gleiche `id` und `sig` löst nichts aus). Das ist gezielt (`map.refreshTiles(quelle, kacheln)` auf Gelände- und Schattierungsquelle), entprellt über 300 ms und je Kachel einmal.
  - Zweiter Besuch: Der Löser holt die Gruppen aus seinem Cache, die Formen stehen sofort im Speicher; eine neu geladene Kachel wird gleich geformt.
- **Caches getrennt.** Eigenes Protokoll und eigene URL mit Formversion (`SHAPE_VERSION`, in `map/dem-urls.ts`): geformte und rohe Kacheln teilen weder MapLibres Kachelspeicher noch irgendeinen Browser-Cache. Beim Einschalten bekommen die Quellen `setTiles(geformt)`, beim Ausschalten wieder die alte URL; `composeStyle` nimmt die URL des Augenblicks (Basiskartenwechsel). Der Löser liest sein Gelände weiter direkt von Mapterhorn (`elevationTiles`), nie geformt (Test: nichts unter `src/pro` nennt das Protokoll).
- **Kosten** (Test `ext/terrain-shaping.both.test.ts`, Liebknechtbrücke, 26 Formen): `shapeTile` 0,5–0,8 ms in z14, 1,5 ms in z15, 4,5 ms in z16. Dazu Dekodieren und PNG-Kodieren; alles zusammen im Worker, der Hauptthread kopiert nur die Kachelbytes.
- **Liebknechtbrücke** (z16): Pads auf 33,7 bis 40,7 m (die meisten 36,6 bis 37,4 m); höchste Hebung 9,4 m (ein Fußweg, dessen Ende 4 m über dem Boden steht, mit langer Rampe zum Ufer), meist unter 1,5 m; tiefster Abtrag 2,0 m; etwa 7 000 Pixel verändert.
- **Entfernt oder behalten.**
  - *2.5D-Platten für Straßen am Boden*: **bleiben.** Die Formen heben nur das Gelände unter den Rampen und an den Enden; Straßen am Boden stehen auf dem gelesenen Gelände (`top = max(Boden + 0,12, Rampe)`), die flachen Linien würden also erst mit Phase 4 (Linien mit Höhenprofil) die Platten ersetzen. Ohne die Platten verschwänden außerdem die Kerbs, Pfeile und Zebrastreifen der Bühne, die flachen treten erst bei `roads.present()` zurück.
  - *Tiefen-Zug zur Kamera*: **bleibt.** Er gleicht aus, dass die gezeichnete Kachel in der Detailstufe der Kamera liegt und der Löser in z14 liest; das ändert sich durch Formen nur in Streifen um die Brücken.
  - *Gehweg auf Straßenhöhe ziehen* (`alignCompanions`): **bleibt**; das betrifft die Höhen der Decks untereinander, nicht das Gelände.
- **Nicht gemacht**: Formen für Straßen am Boden ohne Rampe (sie liegen auf dem Gelände; ein geglättetes Bett quer zur Straße käme mit den Linien in Phase 4); geformte Kacheln, die MapLibre schon außerhalb des Bildes im Speicher hat, werden nicht neu angefordert (sie werden beim nächsten Laden geformt); Treppen, die nicht in der Straßennetz-Probe der Ebene stehen.

### Phase 4: Renderer (mit dem Fork)
Aufteilung: **Was eine Linie ist, zeichnet MapLibre; was Volumen hat, zeichnet die Bühne.** Phase 4 ist in 4a (Brücken und Rampen) und 4b (Tunnel und Treppen) geteilt.

> **Stand 2026-12-14:** Die Zwillinge für Fahrbahn, Kerb und Mittellinie der Brücken sind entfernt, die Bühne zeichnet alle Brückenstraßen. Zwillinge gibt es nur noch für
> Tunnel und Straßennamen. Was heute gilt, steht in [STRASSEN.md](STRASSEN.md); die Absätze unten sind der Verlauf.

#### Phase 4a: Brücken und Rampen ✓ (erledigt 2026-12-03, im Client; noch nicht im Browser gesehen)
- **Profile aus dem Löser** (`pro/bruecken/lines.ts`): Jedes Brückenstück (Straße, Fußweg; Bahn nicht) wird samt den Rampen davor zu **einer** Linie: Rampe am Anfang
  (umgedreht), Deck, Rampe am Ende. Die Höhe an jedem Punkt ist die Oberfläche (`pc.z`, Rampe: `top`), absolut über NN im Datum des DGM. Der Punkt, an dem die Rampe
  das Deck trifft, steht nur einmal da, so gibt es dort keinen Sprung (getestet an der Liebknechtbrücke). Eine Verbindung zwischen zwei Decks gehört zum Stück, das sie zuerst baut.
  Das Stück gibt Linie und Höhen als Zahlen (`DeckLines` in `ext/types.ts`, über `host.deckLines`); die Punkte liegen auf dem 1e-7-Raster.
- **Format des Forks** (gelesen in `node_modules/maplibre-gl/src/data/bucket/line_elevation.ts`, `src/style-spec/fork_extensions.ts`; `ext/profile-codec.ts`):
  `line-elevation-profile` ist ein Text aus Läufen, getrennt durch `;`. Ein Lauf ist eine Liste ganzer Zahlen in Dreiern `lng,lat,höhe`: der erste in 1e-7° (absolut) und
  Dezimetern, jeder weitere mit der **Änderung** von Länge und Breite zum Punkt davor, aber der eigenen Höhe (nicht der Änderung). Ein Lauf mit `~` davor misst die Höhe über dem
  Gelände, sonst über NN. Mindestens zwei Punkte, die Punkte liegen auf der Linie (höchstens 8 Kacheleinheiten daneben), außerhalb der Läufe liegt die Linie auf dem Gelände.
  Eine Ebene mit Profil wird in 3D gezeichnet, nur solange Gelände an ist (dafür hält die Ebene `claimTerrain`). `symbol-elevation-profile` hat dasselbe Format.
- **Zwillingsebenen** (`features/bruecken3d/deck-twin.ts`, `strassenmarkierungen.ts`): OFM-Kacheln tragen kein Profil, also gehen die Linien in zwei GeoJSON-Quellen
  (`strassenmarkierungen.deck-roads`, `.deck-marks`, ohne Vereinfachung: ein weggerechneter Punkt nähme seine Höhe mit) mit den Eigenschaften der flachen Quellen (`cls`, `rank`, `w`, `mid`,
  `lv`, `pth`, `br`) und `elevation`. Von **jeder** flachen Brückenebene der Ebene (`net.b.*`, `net.c.*`: Fahrbahn, Mittellinien-Muster) wird ein Zwilling abgeleitet (`deckTwin`): derselbe Entwurf
  (Farbe, Breite in Metern, Filter, Zoombereich, Layout), nur andere Quelle, `.deck` am Namen und `line-elevation-profile`; Breite, Deckkraft und die Nachführung mit der Breite folgen der flachen Ebene.
  Der Kerb ist als Polygon keine Linie: er bekommt eine Randlinie (Fahrbahnbreite + 1,4 m) unter der Fahrbahn. Pfeile und Zebrastreifen (Symbole, Flächen) bleiben ohne Zwilling und fallen auf Brücken weg
  (die Bühne hat sie dort auch nicht gebaut). Die Zwillinge liegen **direkt über der Bühne** (erste Ebene nach dem Marker der Punkte-Ebene): Die Bühne zeichnet erst die Platte, die Linien
  testen im Tiefenpuffer gegen sie und liegen, vom Fork zur Kamera gezogen, über ihr.
- **Stumm statt Filter** (`map/flat-bridges.ts`, `features/bruecken3d/deck-draw.ts`): Die flachen Brücken weichen erst, wenn die Zwillinge **gezeichnet** sind (`bridgesCovered`, gesetzt, wenn beide Quellen ihre
  Daten haben und zwei Bilder vergangen sind; nach 4 s ohne Antwort trotzdem): kein Bild ohne Brücke, keins mit zweien. MapLibre kann nur ganze Ebenen stumm schalten, und die Basiskarten
  zeichnen Brücken meist in denselben Ebenen wie die Straßen (`road-major` …). Deshalb: Ebenen, deren Filter `brunnel=bridge` verlangt (bei `karte` die Ebene `bridge`), werden mit `setLayerMuted` stumm geschaltet,
  **sobald jede Brücke im Bild gedeckt ist** (`complete`: alle veröffentlichten Gruppen haben Linien, und keine Gruppe fehlt wegen fehlender Kacheln); sonst, und für gemischte Ebenen immer, bleibt der
  `within`-Filter über den Korridoren der gedeckten Gruppen (`bridgeGroupFootprints`, je Gruppe). Die eigenen flachen Brückenebenen von `strassenmarkierungen` haben Filter auf `lv`, nicht auf `br`: auch bei ihnen bleibt der Filter.
- **Beschriftung**: Straßennamen auf Brücken (`transportation_name`, `brunnel=bridge`) werden aus den geladenen Kacheln gelesen und mit dem Profil der Deck-Linie, auf der sie liegen (Linie auf 10 m verdichtet), in eine dritte Quelle
  gelegt; von jeder Straßennamen-Ebene der Basiskarte entsteht ein Zwilling (`labelTwin`, gleicher Entwurf, `symbol-elevation-profile`). Die flachen Namen weichen mit `setSymbolClip` (innerhalb der Korridore, ohne Neuladen).
- **Die Bühne baut nur noch Volumen**: Deck: Platte (Oberseite 0,1 m unter der Fahrbahnlinie, Beton), Fascia, Unterseite, Brüstung, Pfeiler; Rampen: nur die Wände (das Gelände ist bis zur Rampe aufgefüllt, Phase 3);
  Bahn behält Schotter und Gleise (MapLibre zeichnet sie nicht); Portale und Treppen wie vorher. Weg sind: Asphalt, Kerb, Gehweg, Mittellinie auf dem Deck, die Rampenfahrbahn, die 2.5D-Platten, Kerbs, Pfeile,
  Zebrastreifen und Mittellinien der Straßen am Boden (`roads.ts` ist nur noch Treppen und `LiftIndex`). Die flachen Straßen bleiben mit Pro stehen (bisher wichen sie); nur die Strichel der Treppen weichen der 3D-Treppe. Stufenlose „Treppen“
  (unter zwei Stufen) baut die Bühne nicht mehr, dort bleibt der flache Fußweg.
- **Straßen am Boden sind wieder 2.5D-Platten** (Entscheidung des Nutzers 2026-12-03, `roads.ts`, `buildStreets3d` in `scene.ts`): Mit Orbis Pro baut die Bühne jede Straße der Ebene 0 wieder als Platte (Asphalt oben, Kerb eine Stufe tiefer, Rand ins Gelände, runde Enden)
  mit Mittellinien, Pfeilen und Zebrastreifen; die flachen Ebenen der Ebene 0 weichen (`roadsChannel.presented`, Pfeile und Zebras nur mit ihren Merkmalen der Ebene 0; Brücken, `.deck`-Zwillinge und Tunnel bleiben). Neben den Decklinien gilt: Wo eine Rampe oder Verbindung die Straße
  trägt (`LiftIndex`), baut die Bühne **nichts** (`offLifts` schneidet die Straße am Rampenfuß); dort ist die Rampe die Linie mit Profil auf dem aufgefüllten Gelände, Markierungen und Pfeile auf ihr entfallen (die Mittellinie ist die der Linie). Die Platte beginnt 2,5 m über dem Ende der Rampenlinie und
  kommt über 8 m von deren Höhe (`FOOT_BLEND_M`, `blendTops`) auf ihre eigene (0,12 m über dem Gelände), ohne runde Kappe dort: weder Lücke noch Stufe (die Platte liegt dort unter der Linie, die sie überdeckt). Weg bleibt, was mit der Rampe nichts mehr zu tun hat: die Brüstungen auf angehobenen Straßen und das Anheben der Straße in die Rampe.
  Nur Straßen der Ebene 0 ohne Brücke; stufenlose „Treppen“ sind wieder ein Fußweg in Treppenfarbe. `SOLVER_VERSION` bleibt 4 (der Löser ist unberührt), der Hash des Netzes ohne Straßen bleibt. Kein Tiefenzug zur Kamera für die Platten (nicht im Browser gesehen: sitzen sie auf dem gezeichneten Gelände, oder braucht der Boden den Zug wieder?).
- **Ein Straßennetz auf der Bühne** (Entscheidung des Nutzers 2026-12-03, `buildStreets3d` in `scene.ts`, `roads.ts`): Die Bühne zeichnet jetzt alle Fahrbahnflächen als ein Netz: Boden, Rampe, Brückendeck und Fußwege, jede Straße ganz entlang ihres Weges (kein Schnitt mehr an Rampen, kein `offLifts`/`blendTops`/`BACK_M`).
  Die Höhe ist Gelände + 0,12 m (Fußweg 0,07 m) und dort, wo eine Rampe oder ein Deck die Straße trägt, dessen Oberkante (`LiftIndex`, Decks mit ihrer Ebene als `tag`); Brückenwege (`br`) kommen aus den Decks, mit derselben Breite, denselben Farben, Mittellinien, Pfeilen und Zebras wie am Boden. Enden, an denen eine andere Straße
  ansetzt, sind flach und überlappen 0,2 m (nur Sackgassen sind rund); Treppenenden nehmen die Höhe der Straße, an der sie ansetzen; vor einem Tunnelportal läuft die Straße 6 m in den Mund. Die `.deck`-Zwillinge von Fahrbahn, Kerb und Mittellinie weichen, solange `roadsChannel.presented` gilt (Beschriftungen, Treppenstriche und Tunnelstraßen bleiben); die Deckplatte darunter ist Gehwegfarbe. Grund: Zwei Zeichner (Bühne am Boden, MapLibre
  auf Decks) passten an den Brückenenden in Breite, Farbe, Markierung und Lage nicht zusammen. `SOLVER_VERSION` bleibt 4 (die gelösten Gruppen sind unverändert).
  Dazu: Brückenwege ohne Deck baut die Bühne wie Straßen am Boden, und die flachen Brückenebenen lassen alle `br`-Features weg, solange `presented` gilt. Ein Deck- oder Rampenstück ohne passenden Netzweg bekommt eine Fläche aus seiner eigenen Linie.
  Die Formen enden unter der Fahrbahn statt auf ihr (Bett 0,45 m, Kopfplatte 0,12 m, am Rampenfuß 0,5 m tiefer; `SHAPE_VERSION` 4), sonst lag das Gelände an den Brückenenden auf oder über der Fahrbahn. Jede Oberkante ist `max(Deck/Rampe, gezeichnetes Gelände + 0,12)` und steigt längs höchstens 1:8.
  Das gezeichnete Gelände rechnet die Bühne mit `pro/bruecken/shape-eval.ts` nach (Kopie von `shapedAt`, weil `src/pro` nicht aus `src/map` importieren darf; `shape-eval.both.test.ts` hält beide gleich). Ein Weg einer tieferen Ebene, der unter einer höheren Fläche durchläuft, fehlt unter deren Fläche. Im Browser an der Liebknechtbrücke geprüft (Westende, Ostende mit dem kurzen Stück auf Ebene 2, Uferweg).
- **Tiefenbereich**: `Stage.render` zeichnet im Bereich `depthRangeFor3D` (`gl.depthRange`), außer auf der Kugel und mit eigenem Bildspeicher; die Schattenkarten laufen im ganzen Bereich. Der Tiefen-Zug zur Kamera entfällt für Decks,
  Pfeiler, Rampenwände und Portale; die Treppen hatten ihn bis 4b (jetzt weg). `alignCompanions` bleibt (Höhen der Decks untereinander).
- **Aus ist aus**: Ohne Pro oder ohne die Option „3D-Brücken“ gibt es keine Zwillingsebene, keine Quelle, keinen Stumm-Aufruf, keinen `setSymbolClip` und kein `setFilter` mehr als auf `main` (getestet).
- **Brüstungen entfernt**: Auf Wunsch des Nutzers (2026-12-03) baut die Bühne keine Brüstungen und keine Mittelleitplanken mehr; Platte, Fascia, Pfeiler und Rampenwände bleiben.
- **Dreiecke** (Liebknechtbrücke, Fixture, ohne Straßennetz): 3 580 vorher, 3 262 nachher (−9 %): Die Platte bleibt, Pfeiler und Brüstung machen den Rest aus. Mit Straßennetz fallen dazu alle Platten der Straßen am Boden weg.
- **`SOLVER_VERSION`** bleibt 2: Gelöst wird dasselbe (der Löser ist unberührt, die Determinismus-Tests gelten weiter), nur was daraus gebaut wird, ist anders.
- **Nicht im Browser gesehen**: Reihenfolge und Tiefentest der Linien über der Platte, Strichelung in Ebenen mit Profil, Beschriftung auf dem Deck, Stummschalten ohne Flackern, die Kante zwischen flacher Straße und Rampenlinie, Schatten mit dem Tiefenbereich.

#### Phase 4b: Tunnel und Treppen ✓ (erledigt 2026-12-03, im Client; noch nicht im Browser gesehen)
- **Tunnelfahrbahn** (`pro/bruecken/tunnels.ts`, `tunnelProfile`): Jeder Tunnel mit Portal wird zu **einer** Linie (Ebene -1) von Portal zu Portal, in Zahlen wie die Decks (`DeckLines.lines`, dazu `DeckLines.tunnels`:
  die Kennungen der Tunnel mit Linie). Regel: Am Portal liegt die Straße auf der Höhe des Einschnitts (`portalCut().level`, die Phase 3 ins Gelände formt; der Einschnitt selbst ist die geformte
  Erde, die flache Straße darauf bleibt). Zwischen zwei Portalen läuft sie gerade von Höhe zu Höhe (höchstens `TUNNEL_GRADE` = doppelte Brückensteigung; reicht das nicht, so steil wie erlaubt von jedem Ende);
  mit einem Portal hält sie dessen Höhe. Im Berg liegt sie nie höher als **3 m unter dem (gleichmäßig gelesenen) Gelände**; die Überdeckung wächst von null am Portal auf die 3 m über die Länge, die eine
  Steigung dafür braucht (so stimmt die Höhe am Portal und die Steigung hält). Danach wird nur nach unten geglättet (vorwärts und rückwärts), die Überdeckung hält also. Bahn bekommt keine Linie (MapLibre zeichnet sie nicht).
- **Zwillinge der flachen Tunnelebenen** (`strassenmarkierungen.ts`): `net.t.case` und `net.t.surf` bekommen wie die Brücken einen Zwilling (`deckTwin`, gleicher Entwurf, nur Quelle, `.deck` und Profil) auf der Quelle `deck-roads`
  (Eigenschaft `lv = -1`, `br = 0`), dazu ausdrücklich `line-depth-occlusion-factor: 1`: Der Unterirdisch-Pass des Forks zeichnet ein Stück unter dem Gelände ohne Tiefentest gegen das Gelände, nur was auf dem
  Boden steht (Bühne, Gebäude) verdeckt es. Die Röhre ist ein dezentes Röntgenbild: der Zwilling hat 0,4 der Deckkraft der flachen Ebene (rund 0,2), denn der Faktor des Forks kennt nur verdeckt oder nicht (kein Zwischenwert), und bei 0,55 las sie sich im Schrägblick wie eine Hochstraße. Zwillinge haben flache Enden (`line-cap: butt`, Verbindungen bleiben rund), sonst ragen runde Kappen über die flache Straße am Brückenende. (Der Faktor dimmt nicht selbst; 0 würde die Straße auch über Gebäude zeichnen.)
- **Flache Tunnel weichen ab Zoom 15** (`map/flat-bridges.ts`, `tunnelCoverAt`): Erst wenn die Tunnellinien **gezeichnet** sind (`tunnelsCovered`, gleiche Warte wie `bridgesCovered`: `afterDrawn`). Unter 15 (14,9) bleibt alles wie auf `main`,
  ab 15 (15,0) gilt die Deckung. Eine Ebene, die nur Tunnel zeigt (`brunnel=tunnel`; bei `strassenmarkierungen` `net.t.*`), wird mit `setLayerMuted` stumm geschaltet, **sobald jeder Tunnel im Bild gedeckt ist**; sonst, und für gemischte
  Ebenen immer, bleibt ein `within`-Filter über den Korridoren der gedeckten Tunnel (`footprintsOfTunnels`). `complete` heißt: kein Tunnel im Bild wurde ausgelassen (Kacheln fehlen, kürzer als 25 m, kein Portal, nicht modelliert wie Fußwegtunnel;
  `BridgeScan.tunnelsWhole`); sonst bleibt der Filter. Brücken- und Tunnelfilter werden in **einem** Durchgang um den Eigenfilter gelegt (`setFlatBridgesHidden(ml, brücken, tunnel)`), nie doppelt.
- **Tunnelmund** (Bühne, `deck.ts` `buildPortal`): Stirnwand (Betonfläche quer über den Mund, bis zum Hang dahinter, höchstens 5 m über dem Sturz), Öffnung mit dunkler Röhre (zwei Töne: Laibung und tiefes Dunkel), keine Stützmauern am Einschnitt (fallen gelassen: auf dem Gelände, das die Karte nach dem Einschnitt zeichnet, der Böschung 1 : 1,5, halten sie nichts zurück und stünden frei darüber), dazu die kurze Hülle in den Berg wie bisher.
  **Kein echter Stencil.** Von einer Custom-Layer aus ist ein Stencil durch MapLibres Gelände nicht möglich: Der Stencil-Puffer der Karte hält die Kachel-Clipping-Masken (Kennungen bis 255, über alle Ebenen derselben Quelle
  behalten), die eine eigene Ebene weder löschen noch wiederherstellen kann; das Gelände steht schon im Tiefenpuffer. Ersatz: Die Öffnung ist ein dunkles Rechteck **auf der Stirnfläche**, dort, wo der Einschnitt endet und der Hang beginnt. Jeder Pixel der Öffnung zeigt
  deshalb ein Stück, das **vor** dem Hang dahinter liegt (normaler Tiefentest, `polygonOffset` wie die anderen Körper): Das Gelände hinter der Fläche wird übermalt, das davor (der Einschnittsboden) verdeckt richtig. Die Röhre ist also ein Blendwerk
  ohne echte Tiefe (kein Röntgenblick durch den Hang bei steilem Blick von oben, den eine Innenbox ohne Tiefentest hätte); die Straße darunter zeichnet MapLibre durch den Berg.
- **Treppen**: `net.steps` (Strichel ab z16) bekommt einen Zwilling mit dem Profil der Treppe (`roads.ts` `stairProfile`: Linie der Treppe auf Höhe der Stufen, eine halbe Stufenhöhe über der Geraden zwischen den Enden, `incline` und Gelände wie in
  `buildSteps`), als Linie der Art `steps` (Ebene 0, `cls = steps`) auf `deck-roads`. Die Bühne baut nur noch Stufenkörper, Geländer (`handrail=*`) und den Rampenstreifen. Die flachen Strichel weichen wie bisher (`roadsChannel.presented`).
  Die Linien der Treppen und Tunnel zählen nicht für die Namen auf Brücken (`deckRuns` nimmt nur Ebene ≥ 1).
- **Tiefen-Zug weg**: der letzte Nutzer (die Treppen) ist umgestellt; `heightPatch` hat keine Zugvariante mehr, es gibt kein zweites Material und keine Kamera-Uniform mehr (`bruecken.ts`).
- **Aus ist aus**: Ohne Pro oder ohne die Option gibt es keine Zwillinge, Quellen, Stumm-Aufrufe, Filter oder Signale (`tunnelsCovered` bleibt null; getestet in `strassenmarkierungen.deck.test.ts`). `SOLVER_VERSION` bleibt 2.
- **Nicht im Browser gesehen**: das Aussehen des Munds (Höhe der Stirnwand zum Hang, ob der Hang kurz vor der Fläche die Öffnung anschneidet), der Unterirdisch-Pass über Stirnwand und Hülle, die Dimmung der Röhre, Stummschalten der
  Tunnelebenen ohne Flackern bei Zoom 15, Strichel auf den Stufen (Tiefenvorsatz des Forks gegen die Stufenkörper), Schatten der Mauern.
- **Später** (gleiches Werkzeug): Navi-Route und ÖPNV-Linien auf Brücken und in Tunneln, Schatten der Decks über `setShading` (mit dem Branch `3d-renderer-lighting-shadows` abstimmen); Fußwegtunnel und Bahntunnel (kein Stück der Bühne, die flachen bleiben).

### Phase 5: Aussehen ✓ (Formen und Materialien erledigt 2026-12-03, im Client; noch nicht im Browser gesehen)
Nur Volumen der Bühne (`pro/bruecken/forms.ts`, gebaut in `scene.ts` hinter dem Deck jedes Stücks). Plan (`planForm`: Zahlen) und Netz (`buildForm`) sind getrennt, beides reine Funktionen in Metern.
- **Wahl der Form** (`bridgeForm`): `bridge:structure` der Hinweise; bei `a;b` zählt der erste bekannte Wert, nichts Bekanntes oder keine Angabe ist Balken. Bekannt: `arch` (auch `tied-arch`), `truss`, `suspension`, `simple-suspension`, `cable-stayed`; `beam`, `humpback`, `floating`, `cantilever`, `simple-brace`, `movable` bleiben wie bisher (bei `humpback` bleibt nur der gelöste Buckel). `bridge:support=pylon` wirkt nur bei Schrägseilbrücken (siehe unten).
- **Zoom**: Formen erst ab Karten-Zoom 15,5 (`FORMS_ZOOM`, bis 15,3 gehalten, damit nichts an der Grenze flackert); `SceneInput.forms` ist sonst aus, dann ist das Netz bit-gleich dem ohne Formen (getestet). `BrueckenPart` baut neu, wenn der Zoom die Grenze kreuzt und eine Brücke Hinweise hat; gelöst wird dabei nichts neu (Cache), `SOLVER_VERSION` bleibt 2.
- **Bogen**: je Spannweite zwischen zwei Auflagern (Anfang, Pfeiler, Ende) ein Bogen (Parabel, 8 Stücke), der 1,1 m neben der Pfeilerachse ansetzt, so hoch über dem Boden wie das Deck Platz lässt (Scheitel knapp unter der Platte, höchstens 0,3 der Spannweite Pfeilhöhe). Kein Bogen, wenn die Pfeilhöhe unter 2 m oder unter 4 % der Spannweite bliebe (Deck zu niedrig über Boden/Wasser) oder das Gelände in den Ring schneidet. Lange Spannweiten (ab 22 m): 2 bis 4 Rippen quer zur Breite, Stützen vom Ring bis zur Platte; kurze: geschlossene Zwickel (Unterseite des Gewölbes über die ganze Breite und je eine Wand an den Deckkanten).
- **Fachwerk**: je Spannweite an beiden Deckkanten (nur wo das Deck eine eigene Kante hat) ein Untergurt an der Kante (0,3 m außen, die Brüstung bleibt innen), ein Obergurt, ein Pfosten je Feldpunkt und eine Diagonale je Feld im Wechsel; Höhe Spannweite/8, auf 3 bis 12 m begrenzt, Feldlänge etwa gleich der Höhe.
- **Hänge-, Schrägseil- und einfache Hängebrücke**: Pylone an den Enden der Hauptspannweite (längste Spannweite zwischen den Auflagern, eine über Wasser zählt 1,5-fach). Hängebrücke ohne Pfeiler: Türme je ein Siebtel der Länge von den Enden; Schrägseilbrücke ohne Pfeiler: ein Pylon in der Mitte; mit `support=pylon` hat eine Schrägseilbrücke an jedem Pfeiler einen Pylon, der eine Spannweite von mindestens 0,6 der Hauptspannweite begrenzt. Fußgänger-Hängebrücke (`simple-suspension`): zwei kleine Türme (Länge/10, 3,5 bis 12 m) an den Enden. Pylonhöhe über dem Deck: Hängebrücke 0,14 der Pylonweite (8 bis 140 m), Schrägseil 0,22 der Hauptspannweite (8 bis 120 m). Ein Pylon besteht aus einem Bein je eigener Deckkante (knapp außerhalb) plus Querbalken (oben, ab 20 m Höhe ein zweiter). Hängebrücke: Hauptkabel je Seite als Parabel zwischen den Pylonspitzen (bis 1,8 m über dem Deck in der Mitte), Hänger alle 6 bis 25 m, Rückhaltekabel von der äußeren Spitze gerade zum Deckende. Schrägseilbrücke: Schrägseile von der Pylonbeinhöhe (0,5 bis 0,96 der Pylonhöhe, die ferneren höher) zur Deckkante alle 8 bis 16 m, bis 0,45 der Nachbarspannweite, zu beiden Seiten.
- **Leichtbau**: Kabel, Gurte und Streben sind Röhren mit drei bzw. vier Seiten ohne Kappen; Bogenrippen und Wände sind einfache Flächen. Dreiecke der Testbrücken (freistehendes Deck, 6 bis 9 m breit): Bogenbrücke 120 m, zwei Pfeiler (3 Bögen): 408; Fachwerk 80 m, ein Pfeiler: 920; Schrägseilbrücke 400 m, zwei Pylone: 392; Hängebrücke 400 m: 524 (jeweils nur das, was die Form dazu baut).
- **Farben** (`palette` in `deck.ts`): `steel` und `cable` (hell und dunkel), Beton wie bisher (hell auf heller Karte, dunkel auf dunkler); Pfeiler (`pier`) etwas dunkler als die Deckunterseite (`under`, auf der dunklen Karte etwas angehoben), und die Plattenoberseite unter den Linien (`slab`) ist zu 88 % Asphaltfarbe und nur zu 12 % Beton: die hellen Streifen zwischen nebeneinanderliegenden Fahrbahnen fallen nicht mehr auf, das Deck liest sich als eine Fläche. Der Netz-Hash der Liebknechtbrücke ist deshalb neu gesetzt (`MESH_BEFORE_HINTS`).
- **Radwege auf Decks**: `bridgeLook` kennt `cycle` (OFM `subclass=cycleway`), `BridgeSample.cycle` und `DeckLine.cycle` tragen es bis zum Zwilling durch (`deckFeatures`: `cls = cycle`, so malt dieselbe Ebene wie flach in der Radweg-Farbe). Radweg und Fußweg mit gleicher Geometrie werden nicht mehr zu einem Stück verbunden (der Schlüssel in `linkedBridges` enthält `cycle`); der Löser ist unberührt.
- **Gelände ohne Brücke** (`freeground.ts`, `SOLVER_VERSION` 3, `SHAPE_VERSION` 2): Das DGM (Mapterhorn) enthält die Brücken selbst: entlang eines Decks steigt das Gelände vom Wasser bis zur Deckhöhe (ein Damm). Gelesen hätte der Löser keine Durchfahrtshöhe, keine Pfeiler und keinen Bogen gesehen. Regel: Für jeden Punkt der Linie wird das Gelände beidseits des Decks in 6, 10, 14 und 20 m Abstand von der Kante gelesen (der Damm einer Straße mit Gehwegen ist so breit wie alle zusammen: bei nur 6 und 10 m traf die Fahrbahn zwischen zwei Gehwegen noch den Damm und behielt einen Streifen auf der Achse) (Normale der Linie, `half` = halbe Deckbreite); das niedrigste davon (untere Hüllkurve, unempfindlich gegen ein Nachbardeck auf einer Seite) ist das Gelände unter dem Deck, aber nie höher als das Gelände auf der Linie selbst (nur ein Damm wird entfernt, ein Einschnitt oder eine Straße unter dem Deck bleibt). An Enden, an denen das Deck am Boden aufliegt (`grounded`), blendet der Effekt über 12 m (smoothstep) in das echte Gelände aus, damit Widerlager, Platz (`pad`) und Rampe das wirkliche Gelände treffen. Danach wie bisher `steadyGround` (Median). Alles, was der Löser unter dem Deck am Boden misst (Durchfahrt, Pfeiler, Bogen, Fachwerk, Pylonfüße), nutzt dieses Gelände; Rampen und Verbindungen lesen weiter das echte.
  Dieselbe Zahl formt das Gelände: erste Form `dig` („Brücke aus dem Gelände nehmen“, `shapes.ts` `UnitBuilder.dig`, `shape-dem.ts` `digSegment`) ab Dammhöhe 0,5 m: entlang der Deckachse wird das Gelände nur nach unten auf das Gelände ohne Brücke gesenkt, über Deckbreite + 1 m, dahinter 3 m Übergang (smoothstep); hinter dem Anfang nichts (wie Betten), die Enden laufen mit dem Ausblenden von selbst in das echte Gelände. Erste Phase der Formen (vor Bett und Platz). Test: `ext/bridge-dig.both.test.ts` (Damm über einem Tal), `freeground.test.ts`.
- **Tests**: `forms.test.ts` (Formwahl mit `a;b` und unbekannt, Bogen unter dem Deck und über dem Boden, Fachwerkhöhe, Pylone an der Hauptspannweite, Kabelenden an Deckkanten und Pylonspitzen, Farben hell/dunkel, Dreieckszahlen), `determinism.test.ts` (Formen bit-gleich bei beliebiger Reihenfolge, aus ohne Zoom), dazu Radweg in `lines.test.ts`, `deck-twin.test.ts`, `source.test.ts`.
- **Nicht im Browser gesehen**: ob die Bögen im Berliner Gelände (Fluss: DGM ist die Oberfläche) tief genug sitzen und nicht an den Widerlagern in der Böschung verschwinden, Pylone auf Brücken, die als mehrere Wege kartiert sind (jedes Stück baut seine eigenen Beine; Querbalken nur, wo beide Seiten eine eigene Kante haben), Fachwerk gegen die Brüstung, Farben der Pfeiler auf der dunklen Karte, Hänger und Seile bei Zoom 15,5 (unter einem Pixel dick).
- **Später** (nicht in dieser Phase): Schatten (`setShading` des Forks, mit dem Branch `3d-renderer-lighting-shadows` abstimmen), Flussufer unter kurzen Brücken, Pfeile und Zebrastreifen auf Decks, Navi-Route und ÖPNV-Linien auf Decks und in Tunneln; für die Formen: Fachwerk mit Querverband oben, Bögen über dem Deck (Stabbogen, `tied-arch` ist vorerst ein Bogen darunter), geneigte Pylone, Seile der Hängebrücke über die Seitenfelder mit Hängern.

### Kreuzungsflächen (2026-12-05)
- **Idee** (nach OSM2Worlds `NetworkCalculator`, dazu runde Bordsteinecken): Wo Straßen sich treffen, werden sie bis dorthin gekürzt, wo sich ihre Ränder treffen (plus Eckradius, höchstens 4 m); die Mitte ist **eine** Fläche mit eigenem Kerb (`pro/bruecken/junctions.ts`, eingehängt in `buildStreets3d`).
- **Was eine Kreuzung ist**: drei und mehr Arme an einem Punkt (gleiche Ebene, gleiche Höhe), oder zwei Straßenenden mit anderer Breite (Übergang über 3 m je Meter halber Breite) oder scharfem Knick (ab 20°). Fuß- und Radwege bleiben, wie sie waren. Liegen zwei Wege aufeinander (doppelt kartiert oder doppelt in den Kacheln), zählt nur der breitere.
- **Zusammenfassen**: Würden sich die Schnitte zweier Knoten auf dem Stück dazwischen treffen (zwei Fahrbahnpaare kreuzen sich), ist es eine Kreuzung (Stück höchstens 30 m, Kreuzung höchstens 45 m).
- **Höhe**: Jede Mündung hat die Höhe ihrer Straße, quer waagerecht; dazwischen wird interpoliert. Nur wo das Gelände durchstoßen würde, wird die Fläche unterteilt.
- **Rückfall**: Käme ein Umriss heraus, der sich selbst schneidet, bleiben die Straßen dort wie vorher.
- **Gemessen** (neun z14-Kacheln um die Liebknechtbrücke, 5 800 Straßen): rund 4 100 Knoten gelöst, 33 verworfen; Straßenbau etwa 0,4 s länger (13 %).
- **Offen**: im Browser ansehen; Haltelinien; Gehweg um die Ecke; Gelände unter den Kreuzungen formen; die Befahrungsflächen (`?flaechen`) beim Zusammenführen vor die Kreuzungsflächen setzen.

### Deckbreite aus dem Umriss (2026-12-05)
- Dem Umriss der Hinweis-Kacheln folgt das Deck je Seite bis zur Höchstbreite (30 m), auch wenn der Weg weit neben der Mitte liegt (vorher 14 m über die geschätzte Kante: die Friedrichsbrücke war halb schmal).
- Endet der Umriss mit dem Deck, behalten die letzten 12 m die Breite, die dort weiter innen gleichmäßig gilt (vorher liefen die Enden spitz zu, weil die Messstrahlen die schräge Endkante trafen oder verfehlten).
- Gemessen an 91 Stücken mit Umriss um die Liebknechtbrücke: 13 ändern sich um mehr als 2 m, alle an Trichtern oder zu schmalen Stücken.

### Zuwege an breite Brücken (2026-12-05)
- Ist ein Deck an seinem Ende je Seite mindestens 2 m breiter als der Weg, der geradeaus weiterführt, weitet sich der Boden davor: eine flache Fläche in Gehwegfarbe unter dem Weg, am Deckende so breit wie das Deck, nach 6 bis 16 m in einer Kurve auf Wegbreite (`pro/bruecken/aprons.ts`). Keine bei Deckenden über 2,5 m Höhe, an Anschlüssen zwischen Decks, und wenn kein Weg geradeaus weiterführt.
- In den Berliner Testkacheln: 29 Stellen bei 126 Brückenstücken.
- Offen: im Browser ansehen (auch ob eine Fläche über Ufer oder in Gebäude ragt); Gelände darunter formen; eine Straße, die kurz vor der Brücke in einen Fußweg übergeht, endet weiter stumpf auf der Fläche.

### Gelände unter den Straßen (2026-12-07)
- Die Straßenplatte ist quer eben, auf der Höhe des Geländes unter ihrer Mitte. Daneben stieg das Gelände stellenweise über den Bordstein (an der Karl-Liebknecht-Straße am Rand bei rund einem Drittel der Messpunkte) und verdeckte die Straße.
- Wo das so ist, wird das Gelände unter der Straße auf die Höhe der Mitte gesenkt (`pro/bruecken/streetbeds.ts`, `dig`, nur nach unten), gesammelt je Zelle von rund 270 m (`g:`). Nicht an Rampen, Decks und Tunnelmündern; Boden mehr als 2 m über der Straße löst nichts aus.
- Offen: im Browser ansehen; Ruckeln beim Nachladen der Geländekacheln; weit entfernte, grobe Geländekacheln (unter z14) bleiben unverändert.

### Kreuzungen ohne gemeinsamen Punkt (2026-12-07)
- Die vereinfachten Linien der Kacheln haben nicht an jeder Kreuzung einen gemeinsamen Punkt. Dort lagen die Platten übereinander (Bordstein quer über der Fahrbahn). `junctions.ts` setzt jetzt selbst einen, wenn zwei Straßen gleicher Ebene sich in etwa gleicher Höhe kreuzen oder eine auf der anderen endet.
- Fuß- und Radwege laufen an Straßen 2 cm unter dem Bordstein durch (vorher auf gleicher Höhe oder darüber: sie schienen durch Zebrastreifen und Fahrbahn).
- Offen: im Browser ansehen.

### Gerade Straßen (2026-12-07)
- Straßen stehen nicht mehr auf dem rohen Geländemodell, sondern auf einem geglätteten (`pro/bruecken/levelground.ts`: Mittel über 18 m Umkreis; was mehr als 1,5 m vom mittleren Wert abweicht, zählt nicht). Gemessen um den Alexanderplatz: Der Höhenknick über 12 m sinkt im 90-%-Wert von 45 auf 11 cm. Hänge bleiben, Buckel verschwinden, und Straßen, die sich treffen, haben dort dieselbe Höhe.
- Das Gelände wird den Straßen angepasst: abgesenkt wie bisher und jetzt auch angehoben (`bed`), wo es mehr als 12 cm darunter liegt (`streetbeds.ts`).
- Offen: im Browser ansehen; Ladezeit der Geländekacheln; Rampenfüße rechnen noch mit dem rohen Gelände.

### Nachbesserung Gelände und Glättung (2026-12-07)
- Straßen lagen wieder unter dem Gelände: Eine Geländekachel, die beim Eintreffen neuer Formen noch unterwegs war, wurde nie nachgefordert (`map/dem-shaping.ts`, `record`). Außerdem hoben Straßenbetten stellenweise Nachbarstraßen zu.
- Jetzt wird unter jeder Straße am Boden abgesenkt (nicht mehr nur, wo ein Test etwas findet), 5 cm unter ihr Gelände und nach allem Anheben (`dig` mit `late`).
- Die Höhen werden zusätzlich entlang des ganzen Straßennetzes ausgeglichen (`levelground.ts`, `evenOut`); Rampen, Decks und Tunnelmünder bleiben fest.
- Offen: im Browser ansehen; Ladezeit der Geländekacheln.

### Gabelungen und Einfädelspuren (2026-12-07)
- Verlassen zwei Arme eines Knotens ihn in weniger als 45° zueinander, gibt es keine Kreuzungsfläche mehr (der Umriss kam dort mit Zacken und Löchern heraus). Die Fahrbahnen laufen ineinander, Bordsteine liegen unter dem Asphalt, am Knoten füllt eine runde Fläche die Kerben (`junctions.ts`, `forks`). Überlappende Straßen bekommen dort die höhere der beiden Höhen.
- Offline von oben geprüft an 52.5193 N 13.4128 O; offen: im Browser ansehen.

## 6. Reihenfolge und Aufwand

| Schritt | Aufwand | Effekt |
|---|---|---|
| Treppen-Striche 2D | klein | sofort sichtbar, weltweit, unabhängig von allem |
| Phase 0 und 0b | klein | Fortschritt messbar; Fork-Entscheidung möglich |
| Phase 1 (deterministisch lösen) | mittel | stabile Brücken weltweit, weniger Sonderregeln |
| Phase 2 (Hinweis-Kacheln) ✓ | mittel | echte Höhen, wo OSM sie kennt |
| Phase 3 (Gelände formen) ✓ | mittel | Rampen, Einschnitte und Straßen am Boden passen |
| Phase 4a (Linien auf Brücken, Bühne nur Volumen) ✓ | mittel | Fahrbahn, Markierung, Gehweg auf Decks von MapLibre, kein Tiefen-Zug, Namen auf dem Deck |
| Phase 4b (Tunnel-Mund, Treppen-Strichel) ✓ | mittel | Tunnelfahrbahn unter dem Gelände, Treppen mit Profil |
| Phase 5 (Formen, Materialien, Radwege) ✓ | mittel | Bogen, Fachwerk, Pylone und Kabel; Beton/Stahl; Radweg-Farbe |

## 7. Offene Entscheidungen
1. ~~`5a0240` jetzt mergen?~~ Ja: gemergt. Der Schalter „3D-Brücken, Treppen und Tunnel (Beta)“ der Ebene Straßen & Brücken ist entfernt: Mit Orbis Pro ist 3D immer an.
2. ~~Fork?~~ Ja, Grundlage (#114). Die Bühne zeichnet nur noch Volumen, Linien kommen von MapLibre.
3. ~~Hinweis-Kacheln: mit allen Treppen, oder nur mit getaggten (`step_count`/`handrail`)?~~ Nur Treppen mit Tags: Die Basiskarte kennt alle Treppen schon (OFM, 2D und 3D); die Hinweise ergänzen nur, was dort fehlt.

## 2026-12-07: Straßen am Tunneleingang zu hoch

Die Straßen wurden vor dem Eintragen der Tunnel-Einschnitte gebaut und kannten sie nicht: das Gelände lag am Portal rund 4,5 m tiefer, die Fahrbahn blieb oben.
Jetzt folgt eine Straße, die in der Flucht eines Portals läuft (`cutLevelAt` in `shapes.ts`: bis zur halben Tunnelbreite neben der Mitte, etwa gleiche Richtung),
dem Niveau des Einschnitts, und `evenOut` lässt diese Punkte in Ruhe. Straßen daneben und Wege über dem Portal bleiben oben.
Offen: neben dem Einschnitt gibt es keine Stützmauer, eine oben bleibende Nachbarspur kann mit ihrer Kante über dem Einschnitt stehen.

## 2026-12-07: Stützmauern am Tunnel, Kreuzung über zwei Fahrbahnen

- `cutwalls.ts`: Mauern beiderseits des Einschnitts mit Abdeckplatte; unter einer Straße nur die Mauerfläche, 20 cm unter der Fahrbahn (eine Platte wenige cm
  darunter flimmerte durch). Die Böschung des Einschnitts ist dafür steil (`CUT_WALL_SLOPE`), seine Sohle schmaler (`CUT_EDGE_M` 0,5), `SHAPE_VERSION` 6.
- `junctions.ts`: zwei nebeneinander liegende Arme verschiedener Knoten (`sideBySide`) liefen im Umriss durch einen Punkt in der Mitte (Spitze und Zipfel,
  52.5181/13.4097). Der Umriss folgt jetzt der Verbindungsstraße, mit runden Ecken.

- Gabelungen (52.5191/13.4127) haben jetzt einen eigenen Umriss (`forkOutline`): die spitzen Arme bis dahin, wo sich ihre Ränder treffen, die übrigen laufen in
  einer Kurve ineinander. Der runde Flicken bleibt nur, wo die Straßen dafür zu kurz sind.

## 2026-12-07: Treppen

Die flachen Treppenstriche wurden zusätzlich als angehobene Kopie auf das Treppenprofil gelegt und standen als große Quadrate über den 3D-Stufen. Die Kopie
(`stepsLine`, `stairProfile`, `DeckLine.kind: steps`) ist entfernt: die Stufen baut die Bühne, ohne Orbis Pro bleibt die flache Ebene `net.steps`.

Treppen am Hang (Volkspark Friedrichshain, 52.5282/13.438): die Stufen liefen als gerade Schräge zwischen den Enden und verschwanden im Hügel. Eine Treppe mit
beiden Enden am Boden folgt jetzt dem Gelände, wo es mehr als 30 cm abweicht (`stairLevel`, stetig steigend), und das Gelände wird unter ihr 5 cm abgesenkt.

Zwei Treppen mit kurzem Wegstück dazwischen: an dessen Enden entsteht kein ebenes Podest mehr (die beiden trafen sich mitten im Weg mit einer Stufe von 85 cm,
eine Weghälfte lag unter der Erde).

## 2026-12-07: Brückenende am Kai zu tief (Paris, 48.8542/2.3448)

Das Höhenmodell verschmiert die Kaimauer zum Wasser. Das Brückenende las 32,5 m statt 34,8 m, die Pads ebneten das Ufer dorthin ein, Straße und Treppen standen
darüber. Ein aufliegendes Ende nimmt jetzt die Höhe der Straße dahinter (`endsFromRoad`, 8 und 16 m außerhalb, fortgesetzt bis ans Ende), wenn es mehr als
0,5 m darunter läge. `SOLVER_VERSION` 5; an der Liebknechtbrücke setzen damit auch die Gehwege auf Fahrbahnhöhe auf (vorher 3 m tiefer).

## 2026-12-07: Fußweg 5 m über dem Gehweg, auf den er führt (Liebknechtbrücke)

In OSM endet ein Weg mit `layer=2` (164874307) mitten auf einem Brückengehweg mit `layer=1` (1224670640, Node 11357387522). Der Löser las das als „führt
darüber“. Ein Brückenende, das auf der Linie eines schon gelösten Decks liegt (`meetingOf`, 1 m), übernimmt jetzt dessen Höhe, zählt es nicht als darunter
liegend und bekommt dort kein Vorfeld. `SOLVER_VERSION` 6.

## 2026-12-07: Brückenfahrbahn 6 m hoch mit runder Nase (Gertraudenstraße, 52.5124/13.4035)

Eine Richtungsfahrbahn verlangte 4,7 m Höhe über einer „kreuzenden Straße“ direkt an ihrem Widerlager: der anschließenden Straße, in den Kacheln ein Stück
verschoben. Kreuzungen näher als 2,5 m an einem aufliegenden Ende zählen nicht mehr (`bridgeNeeds`).
