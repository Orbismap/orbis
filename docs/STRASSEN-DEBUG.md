# 3D-Straßen debuggen

Nur im Dev-Server. Einschalten: in der Ebene „Straßen & Brücken“ die Option **Debug-Ansicht**, oder `?strassendebug` vor dem `#` in der Adresse:

    http://localhost:5173/?strassendebug#/@52.5193,13.4128,18.45z,54b,35p?l=strassenmarkierungen&b=orbis-dark&g=1

Braucht Orbis Pro (3D) und Zoom ab 15,2.

## Was zu sehen ist

Ohne Tiefentest, in echter Höhe: Straßenachsen mit Stützpunkten (weiß; Fuß-/Radwege grün; von Rampe oder Deck getragen orange), Kreuzungsumrisse (gelb: Bordstein, cyan: Mündung), Gabelungen (magenta), aufgegebene Kreuzungen (rotes Kreuz). Beschriftung `#Nr Klasse Breite`, `J` Kreuzung, `F` Gabelung.

## `window.__strassen`

| Aufruf | Antwort |
|---|---|
| `summary()` | Anzahl Straßen, Kreuzungen, Gabelungen, aufgegebene, Geländeformen, Bauzeit |
| `check(radiusM)` | um die Bildmitte: Anteil der Straßenfläche unter dem gezeichneten Gelände (schlimmste Stellen), Höhenknicke über 3 %, aufgegebene Kreuzungen |
| `probe(lng, lat)` | an einem Ort: Gelände gelesen / geglättet / gezeichnet, Straßen, Kreuzungen, Gabelungen. Ein Klick auf die Karte schreibt dasselbe in die Konsole |
| `show({…})` | `lines`, `junctions`, `shapes` (Geländeformen: rot Absenken, blau Anheben), `labels`, `mesh` (Straßen ausblenden), `wireframe` |
| `dump(radiusM)` | das Straßennetz um die Bildmitte als JSON-Text |
| `last` | der letzte Bau (Szene, Ursprung, Netz); `last.scene.debug.decks` je Brückenstück Eingaben (`grounded`, `joins`, `needs`, Boden) und Höhen |

`check` misst gegen die geladenen Geländekacheln: nach dem Verschieben ein paar Sekunden warten. In einem Hintergrund-Tab baut die Karte nicht zuverlässig.

## Von oben zeichnen, ohne Browser

Die Ausgabe von `dump()` in eine Datei schreiben, dann:

    STREETS_DUMP=/pfad/dump.json STREETS_SPAN=80 pnpm exec vitest run src/pro/bruecken/render.tool

Ergibt `dump.json.png` (flaches Gelände, Kreuzungen gelb, Gabelungen magenta). Für Fehler im Grundriss; Höhenfehler zeigt nur der Browser.

## Fallen

- Dev-Server: Nach Änderungen liegen Module unter `…?t=…`; ein eigener `import()` in der Konsole kann eine zweite Instanz laden. `window.__orbis` und `window.__strassen` sind die richtigen.
- Geländeformen wirken erst, wenn die Kacheln neu geladen sind; bei Zweifeln hart neu laden.
- `check()` zählt an einem Tunneleingang Gelände über der Straße für die Punkte im Portal: dort liegt der Hügel darüber, das ist richtig.
