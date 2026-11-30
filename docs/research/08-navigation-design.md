# Navigation: Apple Maps und Google Maps, Stand 30.11.2026

Recherche vor dem Bau von Orbis Navigation. Quellen sind Pressetexte und Tests, nicht die Hersteller-Seiten selbst
(`blog.google` lieferte beim Abruf 404, TechCrunch blockte). Jede Aussage trägt deshalb eine Herkunft:

- **[Q]** in einer verlinkten Quelle belegt.
- **[B]** nur auf den mitgelieferten Google-Screenshots zu sehen. Die Screenshots zeigen die neue Oberfläche (siehe
  unten), sind also nicht veraltet, belegen aber nur, was auf ihnen steht.
- **[A]** Annahme oder allgemeines Wissen über Navigations-Apps, nicht für 2026 belegt.

## Das Wichtigste vorweg

1. **Es gab keinen Umbau im November 2026.** Ich habe keine Quelle gefunden, die einen Navigations-Umbau von Google oder
   Apple im November 2026 beschreibt. Der aktuelle Stand ist das Ergebnis von zwei Umbauten früher im Jahr:
   - **Google: „Immersive Navigation“**, angekündigt am 12.03.2026, „größtes Update der Fahr-Navigation seit über zehn
     Jahren“. Seitdem schrittweise ausgerollt: iOS und Android (US, Frühjahr), Android Auto (US, ab 14.07.2026),
     CarPlay und Google built-in. Außerhalb der USA noch nicht überall. [Q]
   - **Apple: Liquid Glass.** iOS 26 (Sept. 2025) brachte das Glas-Design in Maps, iOS 27 (Sept. 2026) schleift es nach und
     bringt eine neu gestaltete **CarPlay-Vorlage für Navigations-Apps**. Eine neue Abbiege-Oberfläche in Apple Maps selbst
     habe ich nicht belegt gefunden. [Q]
2. **Die mitgelieferten Screenshots sind die Immersive Navigation** (dunkelgrünes Banner, runde Knöpfe rechts, roter
   „Exit“-Knopf, blauer Gemini-Stern). Sie stimmen mit den Texten überein und sind **nicht veraltet**. Vorgabe des Auftrags:
   Wo die Recherche etwas anderes sagt, gewinnt die Recherche.
3. Zwei Streitpunkte aus der Nutzer-Kritik, die wir besser lösen können: Google zeigt die **Ausfahrt-Nummer** erst spät
   („Exit 54C“ statt „Ausfahrt Hwy 123 West“), und die Autobahn wird als Kette von „Weiter auf …“-Schritten angesagt, die
   keine Handlung verlangen. [Q: Kommentare unter dem 9to5Google-Artikel]

## Google Maps: Immersive Navigation

### Was neu ist [Q]

- **3D-Ansicht der Umgebung:** Gebäude, Überführungen, Gelände.
- **Kritische Details werden hervorgehoben, wenn sie zur Route gehören:** Fahrspuren, Zebrastreifen, Ampeln, Stoppschilder.
- **Smart Zoom:** die Kamera zieht vor schwierigen Abbiegungen und Spurwechseln zurück (breiterer Straßenausschnitt) und
  geht für die Abbiegung wieder nah heran.
- **Transparente Gebäude** vor kniffligen Abbiegungen, damit die Abbiegung nicht hinter einem Haus liegt.
- **Natürlichere Sprachansagen** mit Landmarken: „Fahre an dieser Ausfahrt vorbei und nimm die nächste Richtung Illinois 43
  South.“ Die Gemini-Modelle werten Street View und Luftbilder aus.
- **Routenalternativen mit Abwägung:** „längere Strecke mit weniger Verkehr“ oder „schneller mit Maut“.
- **Echtzeit-Störungen** (Baustellen, Unfälle) aus Meldungen der Fahrer.
- **Ziel-Vorschau vor dem Start:** Street View, Parkempfehlung; bei der Ankunft werden Eingang, Parkplatz und Straßenseite
  hervorgehoben.
- **Einstellung:** Einstellungen → Navigation → Kartendetails → 3D. Zusätzlich auf Android „Raised buildings routes“.
- **Android Auto / Google built-in:** randloses Layout (edge-to-edge) für beliebige Bildschirmformen, Material 3
  Expressive. Im Auto ist die Kamera ruhiger (weniger Zoom-Bewegung), damit Spuren und Kreuzungen lesbar bleiben.
- **Live Lane Guidance** (Polestar 4, Kamera des Autos liest Fahrbahnmarkierungen). Hardware, nicht übertragbar.
- **Herbst 2026:** Laubfärbung entlang der Fahrstrecke, nur US-Großstädte, nur während der Navigation, bis Ende November.
  Vorübergehend, kein Vorbild. [Q]

### Layout (Handy hochkant) [B, ergänzt durch Q]

| Bereich | Inhalt |
|---|---|
| Oben, volle Breite | **Abbiege-Banner**: dunkles Blaugrün (#2F6B63 ungefähr), großer weißer Pfeil, darunter die Entfernung („300 ft“, fett Zahl, kleine Einheit), rechts der Straßenname in zwei Zeilen. |
| Unter dem Banner, links | **„Dann“-Pille** mit dem übernächsten Manöver, wenn es kurz darauf folgt. |
| Im Banner, unten | **Spurführung**: Reihe von Pfeilen, gültige Spuren weiß und fett, ungültige blass; bei einer Abbiegung steht der Abbiegepfeil auf der gültigen Spur. |
| Rechts, Spalte runder Knöpfe | Kompass (Nordnadel, setzt Norden/Folgen), Suche, Ton (durchgestrichener Lautsprecher = stumm), Routenübersicht/Alternativen (Gabel-Symbol), Melden (Warndreieck mit Plus). |
| Unten links, über dem ETA-Balken | **Tempo-Block**: eigenes Tempo (29 mph) in einem kleinen dunklen Rechteck; mit Tempolimit zusätzlich ein weißes Schild mit dem Limit (40) neben dem eigenen Tempo (37 mph). |
| Unten, volle Breite | **ETA-Balken** mit Griff zum Hochziehen: links die **Ankunft in Minuten** groß (orange/gelb bei Verspätung, grün bei freier Fahrt), darunter Restdistanz und Ankunftsuhrzeit; in der Mitte der Gemini-Knopf (Stern); rechts der **rote „Exit“-Knopf**. |
| Kartenmitte | 3D-Karte, Kamera hinter dem Fahrzeug geneigt, Routenlinie dick und hell, das Fahrzeug als Pfeil oder Auto-Modell, an der Fahrzeugspitze das Straßenschild („Rock Creek and Pot…“). |

### Querformat / Auto (Android Auto, CarPlay) [B, Q]

Aus dem Querformat-Screenshot: Das Banner sitzt **links oben als Karte** (nicht volle Breite), darunter ein schmaler
schwarzer Streifen mit dem Abbiegepfeil (Fahrzeug-Seitenleiste). Der ETA-Balken sitzt **links unten** als Karte, der
Tempo-Block **rechts daneben**, die runden Knöpfe **rechts außen** in einer Spalte. Die Kartenmitte bleibt frei.
[Q: „in der Theorie schiebt die App den Kartenmittelpunkt zur Seite, wenn die Banner erscheinen“ (Engadget).]

### Tag und Nacht [B]

Tag: Karte hell grün-grau, Banner dunkelgrün, ETA-Balken weiß, Routenlinie kräftiges Blau (#2020F0 ungefähr).
Nacht: Karte dunkelblau, Banner dunkelgrün bleibt, ETA-Balken schwarz, Knöpfe dunkel, Routenlinie **Cyan**, Ankunftszeit
gelb.

### Routenfarben [B, A]

Die Routenlinie ist in Fahrt einfarbig blau (Tag) oder cyan (Nacht). Verkehrsfarben (grün/orange/rot) liegen im Auto auf dem
ETA-Balken (grüne Ankunftszeit = freie Fahrt). Der abgefahrene Teil wird nicht mehr gezeichnet. Hinweise auf der Strecke
sind kleine Schilder auf der Linie (Stoppschild-Symbol im Screenshot).

## Apple Maps

### iOS 26 / iOS 27 [Q]

- **Liquid Glass:** Suchleiste, Navigationsmenü und Karten sind durchscheinend, Ortssymbole größer, Karten und Knöpfe
  runder, mehrlagiges Glas-Symbol. iOS 27 „schleift nach“ (Flyover mit KI-gestützter Darstellung, nur wenige Städte).
- **Abbiege-Hinweise** wandern in eine **kleinere Leiste** statt oben die ganze Karte zu bedecken; Ankunftszeit, Dauer und
  Strecke stehen größer. (Nur aus einem Forum-Beitrag, nicht gesichert.)
- **Melden-Knopf** („Vorfall“) rechts während der Navigation.
- **Sprachausgabe:** „Lautstärke“ heißt jetzt **„Sprachsteuerung“** mit **Stumm / Nur Warnungen / Ton an**.
- **Bevorzugte Routen** (auf dem Gerät gelernt) mit Verspätungswarnung, auch ohne laufende Navigation. Nicht in der EU.
- **Suche in natürlicher Sprache:** „Kaffee in der Nähe mit WLAN“. In iOS 27 auch für Routen: „vermeide Mautstraßen oder
  Autobahnen“.
- **CarPlay iOS 27:** neue **Vorlage für Navigations-Apps**: größere Ankunftszeit in einer neu gestalteten Box, verbleibende
  Zeit darunter, Ankunftsbox mit Transparenz, **Abbiege-Karte ohne Transparenz**, senkrechtes App-Dock mit Karte dahinter.
  Die Apps liefern nur Daten, das System zeichnet Banner und ETA. Bekannter Fehler: Die Banner überlappen die Karte, weil iOS
  27 den sicheren Bereich nicht meldet (Apple bestätigt, Stand iOS 27.3 Beta).
- **CarPlay iOS 26:** Mehrfingergesten (Zoomen) bei Mehrfach-Touch-Bildschirmen, eingehende Anrufe als schmales Banner,
  Widgets, größere Schrift.
- **iOS 27:** Apple Maps kann die Route an das Navi des Autos übergeben (wenn unterstützt, etwa wegen Akkuladung beim EV).
- **Genauigkeit:** bessere GPS-Position und Fahrtrichtung (iOS 27). Nutzerkritik bleibt: Tempolimits oft falsch, Baustellen
  und Unfälle fehlen. [Q: Kommentare]

### Was Apple Maps in der Fahrt zeigt [A, allgemein bekannt, nicht für 2026 belegt]

Banner oben mit Pfeil, Entfernung und Straße; Spurführung als Pfeilreihe; unten eine einklappbare Karte mit Ankunftszeit,
Dauer, Strecke und **rotem „Beenden“**; Tempolimit-Schild; Folgemanöver als zweite Zeile („Danach“); 3D-Kamera mit
Neigung; Nachtmodus automatisch.

## Was wir übernehmen

Die Recherche ergibt eine Mischung, die wir **nach dem Muster der Immersive Navigation** bauen (sie ist das neuere und
vollständigere Vorbild und passt zu den mitgelieferten Bildern), mit dem **Material und den Optionen von Apple**
(Liquid Glass bei den Bedienflächen, dreistufige Sprachsteuerung, Meldeknopf).

| Baustein | Entscheidung | Herkunft |
|---|---|---|
| Abbiege-Banner mit Pfeil, Entfernung, Straße | ja, dunkles Blaugrün, 2 Zeilen | Google [B] |
| „Dann“-Pille | ja, wenn das übernächste Manöver < 200 m folgt | Google [B] |
| Spurführung | ja, **aus den Routendaten** (OSRM liefert `lanes`) | Google [B], Daten geprüft |
| Ankunft groß / Rest / Uhrzeit / Beenden | ja, unten; Balken ausklappbar zur Wegliste und zu den Optionen | Google [B], Apple |
| Tempo und Tempolimit | Tempo ja (aus GPS), Limit nur, wenn OpenStreetMap eins kennt | Google [B] |
| Kartenknöpfe rechts | Kompass/Folgen, Suche, Ton, Übersicht/Alternativen, Melden | Google [B] |
| 3D-Kamera mit Smart Zoom | ja: Neigung 60°, Zoom nach Tempo, näher an der Abbiegung, weiter bei Autobahn | Google [Q] |
| Transparente Gebäude | nein (Gebäudeebene ist Teil von „Karten“, wird nicht angefasst) | |
| Tag/Nacht | automatisch nach Sonnenstand, umschaltbar | Google [B] |
| Routenlinie | Tag blau, Nacht cyan; abgefahrener Teil weg; Alternativen grau | Google [B] |
| Alarme | Blitzer auf der Route (vorhandene Daten) als Warnung mit Entfernung und Tempolimit | Apple „Nur Warnungen“ |
| Neu berechnen | bei > 40 m Abstand zur Linie über 5 s; Hinweis „Route wird neu berechnet“ | Google, Apple [A] |
| Sprache | Browser-Sprachausgabe (deutsch); Stumm / Nur Warnungen / Ton an | Apple [Q] |
| Routenoptionen | Alternativen mit Differenz („+4 Min.“), Option „Autobahn meiden“ nur, wenn der Server es kann (kann er nicht) | Google [Q] |
| Querformat / Auto-Layout | Banner und ETA links als Karten, Knöpfe rechts, Mitte frei | Google [B], CarPlay [Q] |
| Besser als Google | Ausfahrt-Nummer / Straßenkennung (`ref`) **immer** im Banner; keine „Weiter auf …“-Schritte als Banner | Nutzer-Kritik [Q] |
| Maut, Verkehrsfarben, Live-Störungen, Gemini, Street-View-Ziel | **nein**: dafür fehlt eine freie Datenquelle ohne Schlüssel | |

## Quellen

- [9to5Google: ‚Immersive Navigation‘ is the biggest Google Maps driving update in a decade (12.03.2026)](https://9to5google.com/2026/03/12/google-maps-immersive-navigation/)
- [MacMyths: Google Maps Immersive Navigation, How the New 3D Display Works](https://macmyths.com/google-maps-updated-with-dynamic-guide-display/)
- [Digitnaut: Immersive Navigation für Android Auto, Rollout ab 14.07.2026](https://www.digitnaut.com/2026/07/google-maps-immersive-3d-navigation-android-auto.html)
- [Android Central: Android Auto, frische Navigation, edge-to-edge](https://www.androidcentral.com/apps-software/android-auto/android-auto-preps-a-fresh-take-on-google-maps-navigation-teases-more-gemini-at-the-android-show)
- [Android Headlines: Laubfärbung auf Fahrstrecken (Okt. 2026)](https://www.androidheadlines.com/2026/10/google-maps-will-now-bring-fall-foliage-to-your-driving-routes.html)
- [iGeeksBlog: Apple Maps in iOS 27 (15.09.2026)](https://www.igeeksblog.com/ios-27-apple-maps-features/)
- [MacRumors: Apple Maps in iOS 26](https://www.macrumors.com/guide/ios-26-maps/)
- [9to5Mac: Apple Maps in iOS 26](https://9to5mac.com/2025/09/18/heres-everything-new-for-apple-maps-in-ios-26/)
- [9to5Mac: iOS 26.5, Suggested Places (17.04.2026)](https://9to5mac.com/2026/04/17/apple-maps-is-quickly-improving-and-ios-26-5-brings-useful-new-addition/)
- [autoevolution: Google Maps in CarPlay nach iOS 27](https://www.autoevolution.com/news/world-meet-the-new-google-maps-for-carplay-after-the-update-to-ios-27-275765.html)
- [Engadget: iOS 27 stört CarPlay mit Google Maps und Waze](https://www.engadget.com/2325353/ios-27-carplay-google-maps-waze-issues/)
- [Supercar Blondie: CarPlay in iOS 27](https://supercarblondie.com/apple-carplay-ios-27-update-new-features/)

## Grenzen dieser Recherche

- Alle Quellen sind Zweitberichte. Farbwerte stammen aus den Screenshots und sind geschätzt.
- Die Apple-Maps-Fahransicht in iOS 27 habe ich nicht aus erster Hand belegt: Die Einträge unter „Was Apple Maps in der
  Fahrt zeigt“ sind Annahmen.
- Die Behauptung, Google habe die Einstellungen „gestrafft“ und ETA/Verkehrsfarben in Menüs verschoben (eine einzelne
  Quelle, Anfang 2026), habe ich nicht übernommen.
