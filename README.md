# Bahnpilot

Züge, S-/U-Bahnen, Trams und Busse live auf der Karte – und jedes Fahrzeug einzeln verfolgen. Läuft unter
[bahnpilot.com](https://bahnpilot.com).

- **Hauptbildschirm:** Vollbildkarte mit allen Fahrzeugen, Suchzeile (Haltestellen, Orte, Linien) und GPS-Button
- **Live-Tracking:** Fahrzeug antippen → Sheet mit Ziel, Verspätung, Halteliste; „Live verfolgen“ hält die Kamera auf dem Fahrzeug.
  Eine Plakette zeigt, woher die Position kommt: „GPS“ (eingecheckte Fahrgäste teilen ihren Standort) oder „Geschätzt“
  (alles aus der API); antippen erklärt sie und sagt, ob mit Echtzeitdaten oder nur nach Fahrplan geschätzt wird
- **Bahnhöfe & Haltestellen:** ab Zoom 12 Bahnhöfe, weiter reingezoomt auch Bus- und Tramhalte. Antippen (oder in der Suche
  wählen) → Sheet mit Verkehrsmitteln, Linien und den nächsten Abfahrten/Ankünften inkl. Verspätung und Gleis; eine Zeile
  antippen öffnet die Fahrt. Bahnhöfe haben neben „Abfahrten“ und „Ankünfte“ einen dritten Tab „Info“ (Daten der DB):
  stufenfreier Zugang, Aufzüge und Rolltreppen mit Status (außer Betrieb zuerst), Ausstattung (Reisezentrum,
  Toiletten, Schließfächer, WLAN, Parken, …), Öffnungszeiten von DB Information und Servicepersonal, 3-S-Zentrale
  und Adresse. Ohne Daten der DB steht dort, dass es keine Infos gibt
- **Filter:** Verkehrsmittel ein-/ausblenden (wird gespeichert)
- **Reise (zweiter Tab):** Verbindungen und Fahrt in einem Tab. Ohne laufende Fahrt öffnet er die Verbindungssuche, mit
  laufender Fahrt direkt die Fahrt (grüner oder roter Punkt am Tab). Ist die Fahrt vorbei oder beendet, zeigt er wieder die
  Suche. Wer sich zuletzt in einem der beiden früheren Tabs befand, landet beim nächsten Start hier
- **Verbindungen (im Tab Reise):** Läuft eine Fahrt, steht sie oben als Karte („Deine Fahrt“: Ziel, Ankunft, wie es läuft –
  grün, orange oder rot); antippen öffnet sie, auf Android führt auch „Zurück“ dorthin. Ohne Fahrt, aber eingecheckt,
  steht dort „Als Fahrt verfolgen“. Start und Ziel eingeben wie in der Bahn-App, Verbindungen mit Echtzeit, Gleisen und
  Umstiegen; Züge, die schon unterwegs sind, öffnen mit einem Tipp die Live-Ansicht auf der Karte; bei der Stationswahl gibt es
  neben „Mein Standort“ auch „Haltestellen in der Nähe“ (bis 2 km, nach Entfernung sortiert, aus denselben
  Stations-Kacheln wie die Karte), in zwei Tabs: „Liste“ und „Karte“ (eigener Standort und dieselben Haltestellen,
  Farbe nach dem wichtigsten Verkehrsmittel; eine angetippte Haltestelle erscheint unter der Karte und wird dort
  gewählt). Der zuletzt gewählte Tab bleibt für die Sitzung. Bis zu zwei Zwischenhalte (nur Haltestellen, keine Adressen), je mit
  Mindestaufenthalt („Ohne Aufenthalt“ = Durchfahren im selben Zug reicht); „Tauschen“ dreht dann die ganze Route um.
  In den Ergebnissen heißt der Umstieg am Zwischenhalt „Aufenthalt in …“, durchfahrene Zwischenhalte sind markiert.
  Das Lesezeichen-Symbol legt eine Verbindung unter „Gemerkt“ ab, bis 24 Stunden nach Ankunft. Das Ticket-Symbol an einer
  aufgeklappten Verbindung öffnet die Suche von bahn.de, ausgefüllt mit dem Einstieg der ersten Fahrt, dem Ausstieg der
  letzten und der geplanten Abfahrt: dort stehen die Preise, gebucht wird bei der DB (eine öffentliche Schnittstelle für
  Preise gibt es nicht). Bahnhöfe der DB kommen mit ihrer EVA-Nummer (aus StaDa) hin, andere Halte mit ihren Koordinaten,
  ohne beides nur mit dem Namen; der Link führt über `/api/tickets` (`shared/tickets.ts`). Nur für Verbindungen, die in
  Deutschland beginnen oder enden, bis 10 min nach der Abfahrt. Nach einer Suche merkt das
  Lesezeichen neben „Aktualisieren“ die ganze Suche (Start, Zwischenhalte mit Aufenthalt, Ziel; „Mein Standort“ ohne
  Koordinaten); gemerkte Suchen bleiben, bis man sie entfernt, und stehen unter „Gemerkt“ als eigene Liste über den
  Verbindungen – antippen sucht sofort neu. Angemeldet sind gemerkte Verbindungen und Suchen auf allen Geräten gleich:
  Abgleich beim Anmelden (was vorher nur auf dem Gerät lag, kommt dazu), nach jeder Änderung, wenn die App wieder in den
  Vordergrund kommt und jede Minute bei offenem Planer. Beim Abgleich gewinnt das spätere von Merken und Entfernen, bei
  Verspätungen und Gleisen der neueste Stand (`shared/saved.ts`)
- **Fahrt (im Tab Reise):** die Fahrt, auf der man gerade ist. Auswählen mit „Fahrt starten“ an einer Verbindung im
  Planer (auch an gemerkten unter „Gemerkt“) oder „Als Fahrt verfolgen“ über dem Planer für den laufenden Check-in. Wer
  ohne Fahrt direkt in ein Fahrzeug eincheckt, hat diese Fahrt (Einstieg bis Ausstieg) gleich als Fahrt. Läuft schon
  eine Fahrt (noch nicht am Ziel oder ohne Weg dorthin), fragt „Fahrt starten“ an einer anderen Verbindung erst nach
  („Laufende Fahrt ersetzen?“); an der Verbindung, die schon läuft, öffnet es nur die Fahrt (`startMode`). Ist man in
  ein Fahrzeug eingecheckt, das die Verbindung nicht nimmt (und liegt sie höchstens 2 Stunden voraus), fragt es danach
  „Noch in S6 eingecheckt“: „Auschecken“ beendet den Check-in, „In die Fahrt einbauen“ stellt das Fahrzeug an den
  Anfang – mit ihm bis zur ersten Stelle, an der es die Verbindung rechtzeitig erreicht (wo eine ihrer Fahrten abfährt
  oder durchfährt, oder wo eine endet, samt Fußweg danach), höchstens bis zum Ausstieg des Check-ins, der dann dorthin
  vorrückt. Erreicht es sie nirgends, geht es ab dem Ausstieg mit der schnellsten Verbindung zum Ziel weiter
  (`joinCheckin`).
  Oben Ziel und Ankunft (mit Verspätung, noch wie lange), daneben „Andere Verbindung suchen“ (die Suche im selben Tab,
  etwa für die Rückfahrt) und die Karte. Nach der aktuellen Fahrt eine Zeile, wie es läuft („Alles im
  Plan“, sonst das schlimmste Problem zuerst, rot oder orange) mit dem Weg zu den Alternativen – aber nur, wenn danach kein
  Umstieg mit eigenem „Alternative finden“ kommt oder die Fahrt selbst ausfällt bzw. nicht hält. Oben im Verlauf steht,
  was jetzt zu tun ist (`journeyGuide`): „Deine Fahrt startet in 19 min“ mit „Mach dich auf den Weg zu …“ (ab 30 min vor
  dem Losgehen, Fußwege eingerechnet), „Umsteigen in …“ mit „Weiter in 4 min“, an Bord „Nächster Umstieg voraussichtlich
  in 20 min in …“ bzw. „Ankunft in … voraussichtlich in …“, am Ende der Fußweg zur Adresse; dazu das nächste Fahrzeug mit
  Zeit und Gleis. Ab 3 min vor der Abfahrt und während der Fahrt fragt es „Sitzt du schon in RB 44?“ mit „Einchecken“
  (Ausstieg der Fahrt markiert), eingecheckt heißt es „Du bist eingecheckt“. Darunter der Verlauf:
  Fahrten mit Gleisen und Live-Zeiten; ein Bahnhofsname (auch die Zwischenhalte) öffnet im Tab Reise ein Sheet mit dem Bahnhof
  (dasselbe wie auf der Karte: Abfahrten, Ankünfte, Info), gleich im Tab „Info“ (`#/journey/stop/…`); Umstiege und Fußwege wie Fahrten mit einem Balken daneben (gepunktet, wenn man zu
  Fuß geht, orange/rot bei knappem oder gefährdetem Anschluss), Umstiege mit Umsteigezeit und Fußweg. Fahrten und
  Umstiege, die noch kommen, wählt ein Tipp aus (erneut: abwählen); sie werden umrandet und bekommen darunter ihre
  Aktionen – eine Fahrt Check-in, Karte, „Alternative finden“ und eingecheckt Chat, ein Umstieg „Alternative finden“
  (plant den Rest ab dem Ausstieg vor diesem Umstieg neu); „Jetzt“ dort, wo man gerade ist (nächster
  Halt, Abfahrt in …), Erledigtes blass; ein Kartensymbol öffnet ein fahrendes Fahrzeug live auf der Karte.
  **Fahrt auf der Karte:** „Karte“ oben neben dem Ziel zeigt die ganze Fahrt auf der Karte (`#/journey/map`): jede
  Fahrt entlang der Gleise in der Farbe ihres Verkehrsmittels (Erledigtes grau), Halte unterwegs als kleine Punkte,
  Start und Ziel gefüllt, Umstiege als Ring mit „Umstieg · 12 min“, Fußwege zwischen zwei Bahnhöfen gepunktet. Die
  Karte zeigt dann nur die Fahrt: keine anderen Fahrzeuge und Bahnhöfe, keine Suchleiste, keine Status-Pillen und kein
  Verkehrsmittel-Filter. Die Fahrzeuge der Fahrten, die noch kommen (auch das, in dem man sitzt), tragen in jeder
  Zoomstufe ihre Linien-Plakette; ihre Position kommt aus ihren eigenen Fahrtdaten (und geteiltem GPS), sie erscheinen
  ab 2 min vor der Abfahrt am ersten Halt ihres Umlaufs.
  Darunter die Liste der Bahnhöfe und Umstiege mit Zeiten, Gleisen, Umsteigezeit und Fußwegen, beginnend bei „Jetzt“;
  ein Tipp zeigt den Bahnhof bzw. die Strecke, „Ganze Fahrt“ wieder alles. Die Strecken kommen aus `/api/trip` (für
  schon erledigte Fahrten lädt die Karte sie nach), die Logik steht in `app/src/lib/journeyMap.ts`. Probleme
  (`shared/journey.ts`): Fahrt fällt aus oder hält nicht, Anschluss gefährdet (Umsteigezeit kürzer als der
  Fußweg), Umstieg wird knapp (weniger als 2 min Luft und kürzer als geplant), Gleiswechsel, 5 min und mehr zu spät
  am Ziel, keine Weiterfahrt. Hält eine Fahrt nicht dort, wo man einsteigen soll (oder fällt sie aus), bleibt das ein
  Problem auch nach der geplanten Abfahrt, und man sitzt nicht darin, sondern wartet noch beim Umstieg bzw. vor dem
  Start. Wer in das Fahrzeug eingecheckt ist, sitzt drin; das Problem verschwindet dann mit der Abfahrt. Bei einem
  Problem bekommt der Tab einen roten Punkt, sonst einen grünen.
  **Alternativen** (Dialog) planen den Rest neu: im Fahrzeug ab dessen nächstem Halt (Sitzenbleiben ist eine der
  Antworten), beim Umsteigen ab dem Ausstieg, vor der Fahrt ab dem ersten Halt (ab 10 min vor der geplanten Abfahrt),
  jeweils bis zum Ausstieg der letzten Fahrt; der Fußweg zur gesuchten Adresse bleibt. Die Verbindung, die die Fahrt
  schon nimmt, steht nicht in der Liste. Ein Label am Rand jeder Alternative zeigt, wie viel früher oder später sie am
  Ziel ist („−5 min“ grün, „+3 min“ orange, ab 5 min rot); „Diese nehmen“ ersetzt den Rest. **Check-in in ein anderes Fahrzeug** (oder bis zu
  einem anderen Halt) passt die Fahrt an: was erledigt ist, bleibt (eine Fahrt, die dort endet, wo man jetzt einsteigt,
  zählt als erledigt, eine, die dort nur durchfährt, endet da), dann die neue Fahrt und ab ihrem Ausstieg die schnellste
  Verbindung zum Ziel; findet sich keine, steht „Keine Weiterfahrt ab …“ im Verlauf. Das gilt für Check-ins nach der
  Auswahl, solange die Fahrt höchstens 2 Stunden voraus liegt oder läuft. Beim Einchecken markiert die Ausstiegsliste
  die Halte, die zur Fahrt passen („Deine Fahrt“). Live-Daten kommen über `/api/trip` je Fahrzeug, alle 30 s bei
  offener Fahrt (oder ihrer Karte), sonst alle 90 s, nur für Fahrten, die noch nicht vorbei sind; Herunterziehen lädt sie
  sofort neu, an den Caches vorbei (`fresh=1`). Unter „Fahrt beenden“ steht, von wann die Daten sind (Datenstand mit
  Sekunden: die älteste Antwort der Fahrten, die noch geladen werden). Gespeichert wird die Fahrt auf dem
  Gerät (`livetransit.journey`), eine Stunde nach der Ankunft verschwindet sie; mit Benachrichtigungen kennt sie auch der
  Server, bis sie vorbei ist
- **Fahrt live (nur in den Apps):** Die laufende Fahrt steht ständig in einer Benachrichtigung, die bleibt – auf Android
  oben in der Mitteilungsleiste (ab Android 16 als „Live-Update“ mit Chip in der Statusleiste), auf dem iPhone als
  Live-Aktivität auf dem Sperrbildschirm und in der Dynamic Island. Ab einer Stunde vor dem Losgehen bis zehn Minuten
  nach der Ankunft: oben Ziel und Ankunft (mit Verspätung), darunter, was jetzt zu tun ist („Losgehen zu …“,
  „Einsteigen in RE 4“, „Umsteigen in …“, „Nächster Umstieg in …“, „Ankunft in …“, an Bord kurz nach der Abfahrt
  „Sitzt du in RE 4?“), mit Linie, Zeit und Gleis, einem Countdown bis zu diesem Moment und einem Fortschrittsbalken
  über die ganze Fahrt (Fahrten in der Farbe ihres Verkehrsmittels, Umstiege als Punkte). Probleme färben sie orange
  (knapp, Gleiswechsel, 5 min und mehr zu spät) oder rot (fällt aus, hält nicht, Anschluss nicht zu schaffen, keine
  Weiterfahrt); ein rotes Problem steht dann als Titel da. Ein Tipp öffnet die Fahrt. Solange sie live angezeigt wird,
  kommen einzelne Benachrichtigungen zur Fahrt nur noch, wenn ein Zug oder Anschluss nicht mehr zu erreichen ist (dazu
  wie bisher Chat und Ende des Check-ins). Im Profil abschaltbar („Fahrt live“); weggewischt bleibt sie für diese
  Fahrt weg
- **Benachrichtigungen (nur in den Apps):** auch bei geschlossener App – wenn sich an der Fahrt etwas ändert (fällt aus,
  hält nicht, Anschluss gefährdet oder knapp, Gleiswechsel, Ankunft 5 min später oder wieder pünktlich, keine Weiterfahrt),
  10 min bevor man losmuss, 4 min vor jedem Umstieg („In 4 min umsteigen in …“ mit Anschluss, Gleis und Umsteigezeit) und
  vor der Ankunft, wenn ein Fahrzeug der Fahrt abfährt und man nicht darin eingecheckt ist („RE 4 fährt ab. Checke jetzt
  ein.“), bei Nachrichten im Chat an Bord und wenn der Check-in endet. Im Profil einzeln ein- und ausschaltbar;
  gefragt wird beim ersten Start einer Fahrt oder einem Check-in. Ein Tipp öffnet die Fahrt bzw. den Chat
- **Chat an Bord:** Wer eingecheckt ist, chattet mit den anderen im selben Fahrzeug. Anstößige Namen und Nachrichten
  lehnt der Server ab (geprüft mit Jev von TypeSafe)
- **Übliche Verspätung:** Der Server misst alle 10 Minuten die Verspätung aller Fahrzeuge in Deutschland (Züge, S-/U-Bahnen,
  Trams, Busse, Fernbusse). Das Fahrzeug-Sheet zeigt neben dem nächsten Halt, wie spät die Linie um diese Zeit im Schnitt
  ist („Ø +4 min“); in den Verbindungen steht es zur Ankunft am Ziel und aufgeklappt bei jeder Fahrt, jeweils für die
  gesuchte Zeit und die Gegend des Ausstiegs. Antippen öffnet die Übersicht: Ø Verspätung und Pünktlichkeit um diese Zeit
  (mit der Angabe, woraus: dieser Wochentag, Montag bis Freitag, alle Tage) und ein Diagramm über den Tag, umschaltbar pro
  Wochentag oder für alle zusammen, dazu die größte Verspätung aller Zeiten mit Datum, planmäßiger Uhrzeit und Halt.
  Ohne genug Messungen steht nichts da
- **Statistik (dritter Tab):** die Verspätungen in ganz Deutschland, umschaltbar zwischen Jetzt, Heute, 7 und 30 Tagen und
  nach Verkehrsmittel (alle Züge, Fernverkehr, Regionalzüge, S-Bahn, U-Bahn & Tram, Busse, Fernbusse), in vier Untertabs:
  **Überblick** (Ø Verspätung, Pünktlichkeit, wie viele wie spät sind, die gerade spätesten Fahrzeuge, bestes und
  schlechtestes Bundesland, Verspätung nach Uhrzeit, Tag und Wochentag, Verkehrsmittel im Vergleich), **Karte** (Heatmap;
  antippen zeigt die Zahlen des Kreises), **Regionen** (Rangliste der Bundesländer, Städte und Landkreise; antippen zeigt
  sie auf der Karte) und **Züge** (Rangliste der Linien und Fernzüge mit Suche; bei „Jetzt“ die spätesten Fahrzeuge,
  antippen verfolgt sie live). Die Ranglisten beginnen mit den spätesten oder den pünktlichsten, sortiert nach Ø Verspätung,
  Pünktlichkeit oder (Züge) größter Verspätung
- **Profil (vierter Tab):** Anmelden mit Google, Name und Bild bearbeiten, Level sammeln (1 Punkt pro Minute eingecheckt
  im Fahrzeug), die letzten eingecheckten Fahrten, Statistik, Darstellung (hell, dunkel oder wie das System) und Sprache
  wählen, Account löschen. Angemeldet zeigt der Chat an Bord Bild, Name und Level
- **Statistik (im Profil):** Fahrten, Zeit an Bord, Strecke, Ø Verspätung bei Ankunft, Pünktlichkeit und Punkte für die
  letzten 12 Monate, ein Kalenderjahr oder alles („Gesamt“); Diagramme pro Monat (Fahrten, Zeit, Strecke, Verspätung,
  bei „Gesamt“ mit mehr als 24 Monaten pro Jahr) und pro Wochentag, Verkehrsmittel, häufigste Linien und Strecken,
  Rekorde und die Liste aller Fahrten
- **Einführung beim ersten Start:** animiertes Tutorial mit Mini-Demos zum Ausprobieren – Karte (Fahrzeug antippen) und
  Check-in, nachgebaut wie in der App („Jetzt einchecken“ → Fahrzeug in der Nähe → „Einchecken“ → Ausstieg wählen →
  GPS-Plakette, Auschecken, Check-in-Karte mit Chat). Wischen, Fortschrittsbalken oder Buttons; Überspringen zählt als
  gesehen. Gemerkt wird das mit Capacitor Preferences (`livetransit.onboarding`,
  Versionsnummer: eine höhere Version in `useOnboarding.ts` zeigt eine überarbeitete Einführung noch einmal)

## Aufbau

```
shared/   Typen + Logik, die Worker und App teilen (Polyline-Codec, Interpolation, Kachel-Mathe, Fahrt, Benachrichtigungen)
worker/   Cloudflare Worker: holt, verdichtet und cached Fahrzeugdaten
app/      Vue 3 + TypeScript + Vite + Capacitor (iOS/Android), Karte mit MapLibre GL
tests/    Vitest-Tests für shared/ und die Worker-Transformationen
```

### Datenquellen

| Was | Woher |
| --- | --- |
| Fahrzeuge, Fahrten, Haltestellen, Abfahrten/Ankünfte, Suche | [Transitous](https://transitous.org) (öffentliche MOTIS-Instanz, europaweit, GTFS + Echtzeit) |
| Ausstattung deutscher Bahnhöfe, Status von Aufzügen und Rolltreppen | [DB StaDa](https://developers.deutschebahn.com/db-api-marketplace/apis/product/stada) und [DB FaSta](https://developers.deutschebahn.com/db-api-marketplace/apis/product/fasta) (DB API Marketplace) |
| Gleise von Regionalzügen und S-Bahnen in Deutschland, Live-Zeiten und Ausfälle von Zügen in Deutschland | [DB OpenBoards](https://developers.deutschebahn.com/db-api-marketplace/apis/product/open-boards) (DB API Marketplace); Gleise nur wo Transitous keins hat, Zeiten wo die DB eine Prognose hat |
| Namen und Schlüssel der Kreise und Städte | [Destatis](https://www.destatis.de), Gemeindeverzeichnis, über das npm-Paket [landkreise-deutschland](https://www.npmjs.com/package/landkreise-deutschland) (CC BY 4.0), fest in `shared/districts.ts` |
| Kartenkacheln | [OpenFreeMap](https://openfreemap.org) (OpenStreetMap), Style „Positron“, zur Laufzeit für hell und dunkel umgefärbt |

Wichtig: Die Positionen sind **aus Fahrplan- und Echtzeitdaten interpoliert** (Abfahrt/Ankunft je Halt inkl. Verspätung,
entlang der echten Streckengeometrie). Es sind keine GPS-Positionen der Fahrzeuge. Ohne Echtzeitdaten zeigt die App
„Fahrplan“ statt einer Verspätung. In den Fahrtdetails heißt jede Position aus der API deshalb „Geschätzt“, auch mit
Echtzeitdaten. GPS gibt es nur, wenn jemand an Bord eingecheckt ist und seinen Standort teilt; dann ersetzt er die
berechnete Position.

### Worker-API

| Endpoint | Inhalt | Cache |
| --- | --- | --- |
| `GET /api/vehicles/{z}/{x}/{y}` | Fahrzeuge einer Kachel (z = 5, 7 oder 10) für die nächsten 4 Minuten | 60-s-Zeitfenster |
| `GET /api/trip?id=…` | Eine Fahrt mit allen Halten (inkl. Gleiswechsel) und Streckenabschnitten (Live-Tracking, die Fahrt und ihre Karte); `&fresh=1` lädt sie neu (Herunterziehen) und ersetzt den Cache-Eintrag, die DB-Tafeln behalten ihren Cache | 15–30 s |
| `GET /api/geocode?q=…&lat=…&lon=…` | Haltestellen/Orte, Haltestellen zuerst, Dubletten entfernt | 1 Tag |
| `GET /api/stops/12/{x}/{y}` | Bahnhöfe/Haltestellen einer z12-Kachel, Steige und Feeds je Station zusammengefasst | 1 Tag |
| `GET /api/stop?id=…` | Station mit Verkehrsmitteln und Linien | 1 Tag |
| `GET /api/station?id=…` | Ausstattung, stufenfreier Zugang, Aufzüge und Rolltreppen eines deutschen Bahnhofs (DB); `available: false`, wenn die DB nichts dazu hat | 5 min |
| `GET /api/stoptimes?id=…&kind=departures\|arrivals&cursor=…` | Nächste 40 Abfahrten bzw. Ankünfte; `cursor` blättert weiter | 30-s-Zeitfenster |
| `GET /api/plan?from=…&to=…&time=…&arriveBy=1&cursor=…&via=…&viaStay=…` | Verbindungen von A nach B (Haltestellen-ID oder `lat,lon`), Ein- und Ausstieg jeder Fahrt mit Haltestellen-ID (zum Weiterplanen); `cursor` blättert früher/später; `via` (bis zu 2×, nur Haltestellen-IDs) mit `viaStay` (Mindestaufenthalt in Minuten, je Zwischenhalt, Standard 0) | 60 s, minutengenau |
| `GET /api/delays?mode=…&line=…&area=…` | Übliche Verspätung einer Linie über die Woche in den Gegenden `area` (mehrfach, `delayArea` in `shared/delays.ts`): `since` und `slots`, je vier Zahlen pro Wochenstunde (Stunde ab Montag 0 Uhr, Messungen, Summe der Verspätungen in s, davon ab 6 min), dazu `record`: die größte Verspätung aller Zeiten (`delay` in s, `at`, `stop`) | 20 min |
| `GET /api/stats?period=now\|today\|week\|month` | Verspätungen in ganz Deutschland: Summen, Stunden, Tage und Kreise, je Verkehrsmittel (`GermanyStats` in `shared/stats.ts`) | 2–30 min |
| `GET /api/stats/map?period=…&filter=…` | Dasselbe für die Heatmap: Rasterzellen mit Kreis, Messungen und Ø Verspätung; `filter` = `trains` oder ein Verkehrsmittel | 2–30 min |
| `GET /api/stats/lines?period=…&filter=…` | Verspätung je Linie bzw. Fernzug; bei `period=now` stattdessen die spätesten Fahrzeuge | 2–30 min |
| `GET /api/health` | Serverzeit (die App korrigiert damit falsch gehende Geräteuhren) | – |
| `GET /api/chat?trip=…&after=…` | Chat eines Fahrzeugs: Nachrichten nach Nummer `after` (höchstens die letzten 100) | – |
| `POST /api/chat` | Nachricht senden (`trip`, `device`, `name`, `text`); 422 mit `fields`, wenn Name oder Text anstößig ist | – |
| `POST /api/chat/name` | Anzeigenamen vorab prüfen lassen | – |
| `POST /api/watch` | Benachrichtigungen: Push-Ziel (FID), Plattform, Sprache, Zeitzone, Themen, Fahrt und Check-in eines Geräts (`device`), dazu wie es die Fahrt live zeigt (`live`: Uhrabweichung, auf dem iPhone die Tokens der Live-Aktivität); `push: false`, wenn der Server keine schickt | – |
| `POST /api/watch/stop` | Keine Benachrichtigungen mehr für `device`; der Server vergisst alles dazu | – |
| `POST /api/watch/live` | iPhone: Push-Token der Live-Aktivität (`token`) der Fahrt `key` eines Geräts (`device`), vom nativen Teil der App; 404, wenn das Gerät diese Fahrt nicht (mehr) hat | – |
| `GET /api/auth/config` | Google-Client-IDs für die Anmeldung (`null` = nicht eingerichtet) | 5 min |
| `POST /api/auth/google` | Google-ID-Token (`credential`) gegen eine eigene Session tauschen → `token` + Account | – |
| `POST /api/auth/logout` | Session dieses Geräts beenden | – |
| `GET /api/me` / `DELETE /api/me` | Eigener Account (Profil, Punkte, die letzten 10 Fahrten, Summen) / Account mit allem löschen | – |
| `GET /api/me/rides` | Alle Fahrten, die der Account hält (für die Statistik) | – |
| `POST /api/me/name` | Namen ändern; 422, wenn Jev ihn anstößig findet | – |
| `PUT /api/me/picture` / `POST /api/me/picture` | Eigenes Bild hochladen (JPEG/PNG/WebP, max. 100 KB) / `{"source":"google"\|"none"}` | – |
| `POST /api/me/saved` | Gemerkte Verbindungen und Suchen abgleichen: `{saved, removed, searches, removedSearches}` des Geräts rein (die Suchen-Listen dürfen fehlen), zusammengeführter Stand des Accounts zurück | – |
| `GET /api/picture/{id}?v=…` | Hochgeladenes Profilbild, wie es der Chat zeigt | 1 Jahr (Version in der URL) |

Alles unter `/api/me` und `/api/auth/logout` braucht `Authorization: Bearer <token>`. Mit Token zählen auch
`POST /api/checkin` (Punkte, Fahrt) und `POST /api/checkin/end` (Fahrt endet) für den Account, und `POST /api/chat`
nimmt Name, Bild und Level aus dem Account.

**Wie das Caching funktioniert:** Fahrzeuge werden pro Slippy-Map-Kachel und 60-Sekunden-Zeitfenster abgefragt. Alle
Clients, die im selben Fenster dieselbe Gegend ansehen, bekommen dieselbe Antwort. Zwei Stufen: In-Memory pro Isolate
(inkl. Zusammenlegen gleichzeitiger Anfragen) und der Edge-Cache von Cloudflare (Cache API, pro Rechenzentrum).
Die Kachelstufe bestimmt, welche Verkehrsmittel kommen: z5 nur Fernverkehr und Fernbusse, z7 zusätzlich Regio und S-Bahn,
z10 alles. Lange Abschnitte (z. B. ICE Frankfurt → Köln) werden auf das Zeitfenster gekürzt, das spart ~75 % Daten.

Die App bekommt pro Fahrzeug die Streckenstücke der nächsten Minuten und rechnet die Position jedes Frames selbst aus.
So bewegen sich die Fahrzeuge flüssig, obwohl nur einmal pro Minute geladen wird.

**Gleise von der DB:** Im deutschen Fahrplan (DELFI), den Transitous nutzt, haben nur Fahrten von DB Fernverkehr ein
Gleis; Regionalzüge und S-Bahnen sind nur dem Bahnhof zugeordnet. Fehlt ein Gleis, ergänzt der Worker es aus
[DB OpenBoards](https://developers.deutschebahn.com/db-api-marketplace/apis/product/open-boards) (`worker/src/dbTracks.ts`,
`worker/src/openBoards.ts`, Schema in `worker/open_api_schemas/`): Abgefragt wird die Tafel (`POST /departures` bzw.
`/arrivals`) der Haltestelle über ihre DHID, die schon in der Transitous-ID steckt (`de-DELFI_de:05315:11201` →
`de:05315:11201`, bei Steigen die des Bahnhofs), inkl. der anderen Haltestellen desselben Bahnhofs
(`boardConfigurations: DIRECT`). Der Zug wird über Zugnummer (`tripShortName`, z. B. `028514`, sonst „RE5 (28514)“)
und Planzeit (±1 min) zum Eintrag der Tafel; passt nichts, bleibt das Gleis leer, ein falsches kommt so nicht zustande.
Gleis ist `platform` (bester Stand), Plangleis `platformSchedule`; weichen sie ab, ist das ein Gleiswechsel.
**Live-Zeiten von der DB:** Der Echtzeit-Feed, den Transitous liest, hinkt dem der DB oft hinterher (in der DB-App steht
die Verspätung schon, bei uns noch die Planzeit). Darum wird jeder Zug im DB-Netz (Fern-, Regionalverkehr, S-Bahn) mit
DHID nachgeschlagen, auch mit Gleis von Transitous. Ist `timeType` der Tafel `PREVIEW` (Prognose) oder `REAL`
(passiert), ersetzt `time` die Zeit von Transitous und die Fahrt gilt als Echtzeit; bei `SCHEDULE` bleibt es bei
Transitous. `cancelled` markiert den Halt als ausgefallen. Die geänderte Verspätung übernehmen die folgenden Halte
derselben Fahrt, nach denen nicht gefragt wurde, bis zum nächsten mit eigener DB-Zeit (Abfahrt nie vor Plan). In
`/api/plan` rücken danach Beginn und Ende der Fahrt, die Fußwege (vor der ersten Fahrt mit deren Abfahrt, sonst mit der
Ankunft davor) und Beginn und Ende der Verbindung mit (`syncPlanTimes`). Busse, Trams, U-Bahnen und die Fahrzeuge auf
der Karte bleiben bei Transitous. Gefragt
wird in 30-Minuten-Fenstern pro Haltestelle und Richtung (das Fenster der Planzeit und der erwarteten Zeit, nahe am Rand
auch das daneben), gecacht 90 s, ab 3 h voraus 15 min. Ergänzt werden Ein- und Ausstiege in `/api/plan` (höchstens 10
Haltestellen pro Suche), die Tafeln in `/api/stoptimes` und in `/api/trip` die nächsten 5 Halte einer Fahrt (für weiter
entfernte behält die Fahrt (Tab „Reise“) das Gleis aus der Verbindung). Der Worker macht pro Isolate höchstens 40
Aufrufe pro Minute, 4 gleichzeitig, pausiert nach einem 429 und liefert bei Fehlern einfach ohne diese Gleise aus;
andere Fehler (z. B. falsche Zugangsdaten) loggt er als `db open boards …`. Ohne die Secrets `DB_CLIENT_ID` und
`DB_API_KEY` (Anwendung im DB API Marketplace mit OpenBoards) bleibt alles wie bei Transitous:

```bash
cd worker && npx wrangler secret put DB_CLIENT_ID && npx wrangler secret put DB_API_KEY
```

**Verspätungen aller Linien:** Ein Cron-Trigger (`triggers` in `wrangler.jsonc`) stößt alle 10 Minuten das Durable Object
`DelayStats` an (`worker/src/delays.ts`, `delayStats.ts`). Es fragt Transitous nach allen Fahrzeugen, die in diesem Moment
in Deutschland unterwegs sind – 9 Anfragen nacheinander, eine pro Gebiet; ist eins zu voll (422), wird es geviertelt, bei
einem 429 bricht der Durchlauf ab. Das sind rund 1300 Anfragen am Tag und am frühen Abend gut 18.000 Messungen pro
Durchlauf.

- **Was zählt:** die erwartete Verspätung am nächsten Halt, nur mit Echtzeitdaten, jede Fahrt einmal pro Durchlauf. Zu früh
  zählt als 0 min, pünktlich heißt weniger als 6 min zu spät (wie in der Statistik). Unmögliches fällt heraus (mehr als
  20 min zu früh, Busse, Trams und U-Bahnen über 1 h, Züge über 6 h zu spät). Ausfälle kennt Transitous hier nicht, sie
  fehlen also in den Zahlen; Fernzüge haben ihre Nummer als Linie, ihre Werte gelten für genau diesen Zug.
- **Vertauschte Echtzeitdaten:** Manchmal stehen die Daten eines Zuges zusätzlich bei einer früheren Fahrt seiner Linie, die
  dann scheinbar ein, zwei Stunden zu spät ist, obwohl sie längst angekommen ist. Zu erkennen daran, dass zwei Züge einer
  Linie auf demselben Abschnitt sekundengenau gleich abfahren und ankommen, planmäßig aber mindestens 15 min auseinander
  liegen: Die frühere Fahrt zählt dann nicht mehr (`findMixups`), auch in den nächsten Durchläufen (`mixups`, 24 h), weil
  die Zeiten nicht an jedem Halt übereinstimmen. Busse, Trams und U-Bahnen sind ausgenommen, sie fahren wirklich dicht auf.
- **Wie es abgelegt wird:** nur Summen, keine einzelnen Fahrten (bis auf die Rekorde): pro Gegend (Raster von etwa 22 × 20 km), Verkehrsmittel und
  Linie je Wochenstunde (deutsche Zeit, nach der planmäßigen Ankunft). Die Gegend trennt gleichnamige Linien verschiedener
  Städte; zwei Linien mit demselben Namen in derselben Gegend fallen zusammen. Der erste Durchlauf ist sofort sichtbar,
  danach gehen die Messungen stündlich gesammelt in die Gegenden. Abgelegt wird in Blöcken von
  zwei Monaten; es zählen der laufende und die fünf davor, also die letzten 10 bis 12 Monate, ältere werden gelöscht.
- **Rekorde:** Pro Gegend und Linie bleibt außerdem die größte Verspätung (ab 1 min) mit planmäßiger Ankunft und Halt
  dauerhaft gespeichert (`records:…`); sie wird nie gelöscht.
- **Was angezeigt wird** (`usualDelay` in `shared/delays.ts`): ab 5 Messungen die gleiche Stunde am gleichen Wochentag;
  werktags erst nach drei Wochen Messung, bis dahin (oder wenn es zu wenige sind) die Stunde von Montag bis Freitag, dann
  die Stunde an allen Tagen, dann alles. In `/api/plan` steht es als `usual` an jeder Fahrt; antwortet das Durable Object
  nicht in 1,5 s, kommt die Verbindung ohne.

**Statistik für ganz Deutschland** (`worker/src/stats.ts`, `shared/stats.ts`): Derselbe Durchlauf zählt auch für den Tab
„Statistik“, ohne zusätzliche Anfragen. Gespeichert werden nur Summen pro Tag (deutsche Zeit, 31 Tage lang), dazu der letzte
Durchlauf für „Jetzt“ mit den 100 spätesten Fahrzeugen je Verkehrsmittel. Es zählt dasselbe wie oben (Verspätung am
nächsten Halt, nur mit Echtzeitdaten, Ausfälle fehlen).

- **Wo:** Der Kreis steckt in der DHID der Haltestelle (`de:05315:…` = Köln, die ersten zwei Ziffern sind das Bundesland).
  Halte ohne DHID (Fernbusse, einige Verbünde) bekommen den Kreis, in dem die Haltestellen ihrer Rasterzelle (etwa
  11 × 10 km) meistens liegen. Städte sind die kreisfreien; Hannover, Aachen, Saarbrücken und Göttingen zählen mit ihrem
  Umland, weil sie sich den Kreis damit teilen.
- **Linien:** Einen RE 1 gibt es in vielen Bundesländern. Kreise gehören zur selben Linie, wenn ein Fahrzeug zwischen ihnen
  gesehen wurde; in den ersten Stunden nach dem Start kann eine Linie deshalb noch in mehrere Teile zerfallen. Fernzüge
  zählen unter ihrer Zugnummer. Busse haben keine Rangliste nach Linie. In den Ranglisten steht nur, was oft genug
  gemessen wurde (`leastFor`, `MIN_MEASUREMENTS`).
- **Heatmap** (`app/src/lib/heatmap.ts`): Die App zeichnet sie als Bild: Jeder Kreis bekommt die Farbe seiner
  Ø Verspätung, benachbarte fließen ineinander (`BLUR_KM`); ohne Messungen in der Nähe bleibt die Karte frei. Die Skala
  richtet sich nach der Auswahl: Das stärkste Rot hat der späteste Kreis, die anderen verteilen sich dazwischen
  (`HEAT_SHARES`, halb nach Rang und halb nach Minuten), die Zahlen darunter sind die echten Minuten. Kreise mit zu
  wenigen Messungen für die Rangliste rücken an den Durchschnitt und werden nie röter als der späteste
  (`districtDelays`). Beim Wechsel von Zeitraum oder Verkehrsmittel blendet sie über (`BLEND_MS` in `GermanyMap.vue`),
  außer das System will weniger Bewegung.
- Fehlt in einem Durchlauf ein Gebiet (Transitous ausgelastet), bleibt „Jetzt“ bis zu 25 Minuten beim letzten vollständigen.

Lokal läuft der Cron nicht von selbst; bei laufendem `npm run dev` stößt ihn
`curl http://localhost:8787/cdn-cgi/handler/scheduled` an.

**Bahnhofsinfos von der DB:** Transitous kennt keine Ausstattung. Den Tab „Info“ füllt der Worker aus zwei weiteren
APIs des DB API Marketplace (`worker/src/dbStations.ts`), mit denselben Zugangsdaten wie OpenBoards – die Anwendung
muss dafür zusätzlich **StaDa – Station Data** und **FaSta – Facility Status** abonniert haben (beide kostenlos). Beide
kennen einen Bahnhof über seine StaDa-Nummer: Die nennt eine kurze OpenBoards-Tafel der DHID (`stopPlaces[].stada`,
ein Eintrag reicht); nennt sie keine (z. B. nachts ohne Züge), sucht der Worker in StaDa nach dem Ort am Anfang des
Namens und nimmt den Bahnhof, der höchstens 600 m von der Haltestelle entfernt ist – sonst gibt es keine Infos, nie
die eines anderen Bahnhofs. Die Zuordnung ist 1 Tag gecacht, die StaDa-Daten 1 Tag, die ganze Antwort (mit dem
Aufzugstatus aus FaSta) 5 min. Fällt FaSta aus, kommt die Ausstattung ohne Aufzüge (`equipment: null`). Pro Isolate
und API höchstens 40 Aufrufe pro Minute, Pause nach einem 429. Für Haltestellen außerhalb Deutschlands oder ohne die
Secrets fragt der Worker niemanden und antwortet mit `available: false`.

**Rücksicht auf Transitous:** Transitous ist ein kostenloser Community-Dienst und antwortet auf Lastspitzen mit
HTTP 429. Der Worker ruft deshalb höchstens 3 Anfragen gleichzeitig ab, pausiert nach einem 429 (Dauer aus
`Retry-After`, sonst 20 s), merkt sich Fehler 10 s lang und liefert währenddessen die letzte gute Kachel aus. Die
App lädt höchstens 4 Kacheln parallel, Bildmitte zuerst, und hält bei `503 + Retry-After` komplett inne.

### Chat an Bord

Wer in ein Fahrzeug eingecheckt ist, kann mit den anderen Eingecheckten chatten: über das Sprechblasen-Symbol im Badge
„Mein Zug“ oder den Button „Chat“ im Fahrzeug-Sheet.

- **Name:** Beim ersten Öffnen fragt die App nach einem Anzeigenamen (2–24 Zeichen). Der Server prüft ihn, die App
  speichert ihn mit Capacitor Preferences (im Browser landet das im localStorage). „Name ändern“ fragt neu.
  Angemeldet schreibt man mit Name, Bild und Level aus dem Profil; die setzt der Server, nicht die App.
- **Moderation:** Jeder Name und jede Nachricht geht vor dem Speichern an **Jev**, das Entscheidungsmodell von
  [TypeSafe](https://typesafe.ai) (`@typesafe-ai/sdk`, Modell `jev-latest`). Gefragt wird per Ja/Nein-Frage, ob der
  Text anstößig ist (Beleidigung, Hetze, Sexuelles, Gewalt, Extremismus, derbe Ausdrücke). Ab einer Wahrscheinlichkeit
  von 50 % wird abgelehnt (`REJECT_FROM` in `worker/src/moderation.ts`). Klappt die Prüfung nicht (kein API-Key,
  Dienst nicht erreichbar, nach 4 s keine Antwort), geht alles ungeprüft durch; der Worker loggt eine Warnung.
- **Speicher:** Ein Durable Object (`ChatRoom`) pro Fahrt hält die letzten 100 Nachrichten und löscht alles einen Tag
  nach der letzten Nachricht. Pro Absender höchstens 8 Versuche pro Minute, mindestens 2 s Abstand.
- **Privatsphäre:** Andere sehen statt der Geräte-ID nur ein Kürzel, das pro Fahrt anders ist.
- **Abruf:** Bei offenem Chat holt die App alle 3 s neue Nachrichten, sonst alle 15 s (für den Zähler am Badge).
- **Grenze:** Ob jemand wirklich an Bord ist, kann der Server nicht prüfen (auch die GPS-Positionen meldet die App
  selbst). Den Chat zeigt nur die App erst nach dem Check-in an.

Den TypeSafe-API-Key einmal als Secret beim Worker hinterlegen (lokal: `TYPESAFE_API_KEY=…` in `worker/.dev.vars`):

```bash
cd worker && npx wrangler secret put TYPESAFE_API_KEY
```

### Benachrichtigungen

Nur in den Apps, über [Firebase Cloud Messaging](https://firebase.google.com/docs/cloud-messaging) (FCM; iOS bekommt sie
von FCM über APNs). Die App (`app/src/composables/useNotifications.ts`, Plugin
[`@capacitor-firebase/messaging`](https://github.com/capawesome-team/capacitor-firebase)) meldet sich mit ihrer Firebase
Installation ID (FID) an und schickt dem Server ihren Stand: wenn sich Fahrt, Check-in, Themen oder Sprache ändern und
wenn sie in den Hintergrund geht (`POST /api/watch`). Ab dann übernimmt ein Durable Object `JourneyWatch` pro Gerät
(`worker/src/journeyWatch.ts`): Es lädt die Live-Daten der Fahrten (dieselben wie `/api/trip`, geteilter Cache), rechnet
mit derselben Logik wie die App (`shared/journey.ts`) und entscheidet in `shared/notify.ts`, was fällig ist:

| Thema | Wann |
| --- | --- |
| Änderungen an der Fahrt | neue Probleme (fällt aus, hält nicht, Anschluss gefährdet, Umstieg knapp, Gleiswechsel, keine Weiterfahrt), jedes nur einmal; Ankunft am Ziel um 5 min später oder früher als zuletzt gesagt |
| Losgehen, Umsteigen, Ankunft | 10 min, bevor man losmuss (Fußweg eingerechnet), bis zur Abfahrt; 4 min vor der Ankunft an jedem Umstieg (mit Anschluss, Gleis, Umsteigezeit) und am Ziel |
| Check-in | wenn ein Fahrzeug der Fahrt abfährt (Live-Zeit) und man nicht darin eingecheckt ist, bis 5 min danach: „RE 4 fährt ab. Checke jetzt ein.“ (ein Tipp öffnet die Fahrt mit „Einchecken“); Ende des Check-ins: wenn seine Zeit abläuft (wie die App ihn beenden würde) oder die App ihn im Hintergrund beendet (am Ausstieg, nicht mehr auf der Strecke, anderes Gerät) |
| Chat an Bord | jede Nachricht der anderen im Fahrzeug, in dem man eingecheckt ist (der `ChatRoom` sagt den angemeldeten Geräten Bescheid) |
| Fahrt live | die Fahrt in einer Benachrichtigung, die bleibt (siehe unten); solange sie läuft, gehen von den Themen oben zur Fahrt nur Ausfall, Halt fällt aus, Anschluss nicht zu schaffen und keine Weiterfahrt einzeln raus (`alertWhileLive`), der Rest steht in ihr |

Wie oft der Server schaut, richtet sich nach der Fahrt: jede Minute ab 45 min vor dem Start, davor alle 3 bzw. 30 min, und
genau dann, wenn eine Erinnerung fällig wird. Was die Fahrt-Seite zeigt, wenn die App in den Hintergrund geht, gilt als
gesehen und kommt nicht noch einmal. Bei offener App zeigt das System nichts (die App zeigt es selbst, außerhalb der Fahrt
als kurzen Hinweis). Die Texte stehen mit allen anderen in den Sprachdateien (`notify.*`, `current.issue.*`), der Worker
liest sie dort (`worker/src/notifyText.ts`). Auf Android gibt es pro Thema einen Kanal, so lässt sich jedes auch in den
Systemeinstellungen abschalten. Ist eine Fahrt vorbei, vergisst der Server sie; alles andere, wenn alle Themen aus sind
(`POST /api/watch/stop`), FCM das Ziel nicht mehr kennt oder sich das Gerät drei Tage nicht meldet.

**Fahrt live** (`shared/live.ts`): Was die Benachrichtigung zeigt, rechnen App und Server mit derselben Logik aus
(`liveCard`): eine „Karte“ mit Kopfzeile, Titel, Text, Linie, Countdown-Ziel, Beginn und Ende der Fahrt, ihren
Abschnitten und Umstiegen – die Wörter schon in der Sprache des Geräts (Texte `liveJourney.*`), die Zeiten auf seiner
Uhr (die App schickt ihre Abweichung von der Serveruhr mit). Der native Teil zeichnet sie nur. Läuft die App, bringt sie
die Karte selbst auf den neuesten Stand (`useLiveJourney.ts`, Plugin `LiveJourney`); sonst schickt der Server sie, sobald
sich etwas daran ändert: jede Minute und genau an den Momenten, an denen sie wechselt (Losgehen, Einsteigen, Abfahrt,
Ankunft, `liveChangesAt`).

- **Android:** eine laufende Benachrichtigung im Kanal „live“ (leise), gezeichnet von `LiveNotification.java`; ab
  Android 16 als Live-Update (`setRequestPromotedOngoing`, `ProgressStyle`, Berechtigung
  `POST_PROMOTED_NOTIFICATIONS`), davor mit einfachem Fortschrittsbalken. Der Server schickt die Karte als
  Datennachricht (`data.live`, Weg damit: `data.liveEnd`), die `JourneyMessagingService` statt des Dienstes des
  Messaging-Plugins annimmt (alles andere reicht sie an ihn weiter). Ein Alarm (ohne das Gerät zu wecken) schiebt den
  Fortschrittsbalken jede Minute weiter und nimmt die Karte nach ihrer Zeit weg.
- **iOS:** eine Live-Aktivität (`JourneyAttributes`, gezeichnet von der Widget-Extension `LiveJourney`, ab iOS 16.2).
  Die App startet sie, wenn sie läuft; sonst startet sie der Server per Push (ab iOS 17.2, mit dem Push-to-Start-Token)
  und aktualisiert sie über ihr eigenes Token (FCM mit `apns.live_activity_token`). Die Tokens gibt der native Teil der
  App an die App (für ihren Abgleich) und direkt an den Server (`POST /api/watch/live`), damit auch eine im Hintergrund
  gestartete Live-Aktivität ihre Updates bekommt. Kommt das Token nicht binnen 3 Minuten, schickt der Server wieder
  einzelne Benachrichtigungen. Countdown und Fortschrittsbalken laufen von selbst.

**Einrichten (einmalig):**

1. In der [Firebase-Konsole](https://console.firebase.google.com) ein Projekt anlegen (am besten das Google-Cloud-Projekt der
   Anmeldung) und darin eine Android-App (`com.traummedia.livetransit`) und eine iOS-App (Bundle-ID `app.livetransit`) registrieren.
2. **Android:** `google-services.json` nach `app/android/app/` legen; `app/build.gradle` wendet das Google-Services-Plugin
   dann an.
3. **iOS:** `GoogleService-Info.plist` in Xcode in die Gruppe „App“ ziehen (Target „App“ angehakt). Bei Apple einen
   APNs-Schlüssel (.p8) anlegen und in Firebase unter Projekteinstellungen → Cloud Messaging hochladen. Die Fähigkeit „Push
   Notifications“ steht schon in `App.entitlements`, „Background Modes → Remote notifications“ in der `Info.plist`. Für
   die Live-Aktivität gibt es das Target `LiveJourney` (Widget-Extension, Bundle-ID `app.livetransit.LiveJourney`):
   in Xcode dasselbe Team wie für die App wählen und bei neuen Versionen Version und Build wie bei der App setzen;
   `NSSupportsLiveActivities` steht in der `Info.plist`. Der APNs-Schlüssel muss Live-Aktivitäten erlauben (ein
   .p8-Schlüssel mit „Apple Push Notifications service“ kann das).
4. **Worker:** in der Google-Cloud-Konsole einen Service-Account mit der Rolle „Firebase Cloud Messaging API Admin“ anlegen,
   einen JSON-Schlüssel erzeugen und als Secret hinterlegen. Ohne ihn antwortet `/api/watch` mit `push: false`, die App
   sagt dann im Profil, dass Benachrichtigungen auf dem Server noch nicht eingerichtet sind.

```bash
cd worker && npx wrangler secret put FCM_SERVICE_ACCOUNT < service-account.json
```

Ohne `google-services.json` bzw. `GoogleService-Info.plist` laufen die Apps wie bisher, nur ohne Benachrichtigungen (das
Profil sagt, dass sie nicht eingerichtet werden konnten). Im Web gibt es keine; den Firebase-JS-SDK, den das Plugin dort
bräuchte, ersetzt `app/src/lib/firebaseWebStub.ts`.

### Profil & Anmeldung mit Google

Der vierte Tab „Profil“. Ohne Anmeldung gibt es dort nur die Sprachwahl.

- **Anmelden:** Im Browser zeichnet Google Identity Services den „Weiter mit Google“-Button, in den Apps übernimmt das
  native Google-SDK ([`@capgo/capacitor-social-login`](https://github.com/Cap-go/capacitor-social-login), Google lässt
  seine Anmeldeseite nicht in einer Webview zu). Beides liefert ein ID-Token, der Worker prüft Signatur (Googles
  öffentliche Schlüssel), Aussteller, Client-ID und Ablauf (`worker/src/google.ts`) und gibt ein eigenes Session-Token
  zurück: `<Account-ID>.<Geheimnis>`. Gespeichert wird nur der SHA-256 des Geheimnisses, höchstens 10 Geräte pro
  Account, nach 180 Tagen ohne Nutzung verfällt eine Session.
- **Speicher:** Ein Durable Object (`Account`) pro Google-Konto hält Profil, Bild, Sessions, Fahrten und Punkte. Seine
  ID ist die öffentliche Account-ID (in Bild-URLs), aus ihr lässt sich das Google-Konto nicht ablesen.
- **Name & Bild:** Der Name startet mit einem vorher gewählten Chat-Namen, sonst dem Google-Vornamen, und wird bei
  jeder Änderung von Jev geprüft. Das Bild ist das Google-Profilbild, ein eigenes (die App schneidet es quadratisch
  auf 256 px zu und lädt es als JPEG hoch) oder keins.
- **Level:** 1 Punkt pro Minute im Fahrzeug. Level 2 braucht 30 Punkte, jedes weitere Level 30 mehr als das davor
  (Level 3: 90, Level 4: 180, Level 5: 300 …, `shared/account.ts`).
- **Wie gezählt wird:** Angemeldet schickt die App mit jeder Check-in-Position ihr Token mit (dazu Linie, Ziel, Ein-
  und Ausstieg, die Verspätung an Ein- und Ausstieg laut Echtzeitdaten und die Meter entlang der Strecke seit der ersten
  geteilten Position; der Account bekommt nie die Position). Gezählt wird die Zeit zwischen zwei angenommenen Meldungen vom
  selben Fahrzeug, also nur, solange die App GPS teilt (Status „Du teilst deine Position“). Lag die App im
  Hintergrund und meldet sich innerhalb von 30 Minuten wieder vom selben Fahrzeug, zählt die Lücke mit. Auschecken
  beendet die Fahrt, sonst endet sie 30 Minuten nach der letzten Meldung.
- **Historie:** Alle Fahrten der letzten fünf Jahre (höchstens 1000 pro Monat) mit Linie, Ein- und Ausstieg, Zeit,
  Punkten, Verspätung und Strecke, gespeichert je Monat (`rides:2026-12`, UTC), damit eine beendete Fahrt nur ihren
  Monat neu schreibt. Die Punkte bleiben auch, wenn alte Fahrten herausfallen. Fahrten aus der Zeit vor den Monaten (die
  letzten 200 im Account selbst) zieht der Account beim ersten Laden um. `GET /api/me` liefert nur die letzten 10,
  die Statistik holt alle über `GET /api/me/rides` und rechnet in der App (`app/src/lib/rideStats.ts`).
- **Verspätung:** Die der letzten Meldung mit Echtzeitdaten; ohne Echtzeitdaten unbekannt (nicht „pünktlich“). Für
  Durchschnitt und Pünktlichkeit zählt die Ankunft am Ausstieg, zu früh als 0 min; pünktlich heißt weniger als
  6 Minuten zu spät. Fahrten von vor dieser Version haben weder Verspätung noch Strecke.
- **Account löschen:** löscht Profil, Bild, Sessions und Fahrten sofort; schon gesendete Chat-Nachrichten behalten Name
  und Level, bis der Chat nach einem Tag ohne Nachricht verschwindet.
- **Grenzen:** Hochgeladene Bilder prüft niemand (Jev prüft nur Text). Ob jemand wirklich an Bord ist, kann der
  Server wie beim Chat nicht prüfen.

**Einrichten (einmalig):**

1. In der [Google Cloud Console](https://console.cloud.google.com/apis/credentials) einen OAuth-Client vom Typ
   **Webanwendung** anlegen. Unter „Autorisierte JavaScript-Quellen“ die Adresse der App eintragen
   (`https://bahnpilot.com`, dazu `https://livetransit.<account>.workers.dev` und für die Entwicklung
   `http://localhost:5173`).
2. Dessen Client-ID in `worker/wrangler.jsonc` bei `GOOGLE_CLIENT_ID` eintragen und deployen. Leer = keine Anmeldung,
   das Profil sagt dann „noch nicht eingerichtet“.
3. **Android:** je Signaturschlüssel einen OAuth-Client vom Typ Android anlegen (Paketname `com.traummedia.livetransit`, SHA-1
   des Schlüssels): für Builds aus dem Play Store der App-Signaturschlüssel von Google (Play Console → App-Integrität),
   für eigene Test-Builds der Debug-Schlüssel (`cd app/android && ./gradlew signingReport`). Die App meldet sich mit
   der Web-Client-ID an, es gibt nichts weiter einzutragen.
4. **iOS:** einen OAuth-Client vom Typ iOS anlegen (Bundle-ID `app.livetransit`), seine Client-ID bei
   `GOOGLE_IOS_CLIENT_ID` eintragen und in `app/ios/App/App/Info.plist` unter `CFBundleURLTypes` das umgedrehte
   Client-ID-Schema (`com.googleusercontent.apps.…`) als URL-Schema ergänzen.

### Sprachen (i18n)

Die App spricht Deutsch, Englisch, Polnisch und Italienisch ([vue-i18n](https://vue-i18n.intlify.dev)). Die Sprache folgt
automatisch der Browser- bzw. Gerätesprache (`navigator.languages`, erste passende gewinnt); alle anderen Sprachen bekommen Englisch.
Im Profil lässt sie sich fest einstellen (wirkt sofort, auch ohne Anmeldung, gespeichert auf dem Gerät).

- Texte: `app/src/i18n/de.ts` (Quelle), `en.ts`, `pl.ts` und `it.ts` (gleiche Schlüssel, per Typ und Test erzwungen)
- Polnisch hat eine Pluralform mehr (`app/src/i18n/plural.ts`): „1 przesiadka | 2 przesiadki | 5 przesiadek“ statt
  „1 Umstieg | 2 Umstiege“, mit eigenem Text für null davor
- In Komponenten `const { t } = useI18n()`, in Composables/Helfern `t` aus `@/i18n`
- Zeiten, Daten und Zahlen werden passend zur Sprache formatiert (`intlLocale`, `formatDistance`, `formatNumber`)
- Haltestellen- und Zielnamen kommen weiter von Transitous und werden nicht übersetzt

### Hell und dunkel

Unter Profil → Einstellungen → Darstellung: „Systemstandard“ (Vorgabe, folgt dem Gerät auch im laufenden Betrieb), „Hell“
oder „Dunkel“, gespeichert auf dem Gerät (`app/src/composables/useTheme.ts`).

- Farben sind CSS-Variablen in `app/src/styles/main.css`, die dunklen Werte unter `:root[data-theme='dark']`. In
  Komponenten keine festen Farben für Flächen, Text und Linien, sondern diese Variablen; Text auf `--ink` nimmt `--on-ink`
- Ein kleines Skript in `app/index.html` setzt `data-theme` vor dem ersten Bild, damit nichts hell aufblitzt
- Die Karte bleibt derselbe Style und wird umgefärbt, ohne neu zu laden (`app/src/lib/mapStyle.ts`): Grundkarte,
  Ebenen der App und die Ränder der Linien-Schilder
- Die Store-Screenshots sind immer hell; `app/shot.html?…&theme=dark` zeigt eine Szene dunkel

## Entwicklung

Voraussetzung: Node ≥ 22.19, für die Apps Node ≥ 24 (verlangt die Capacitor-CLI).

```bash
npm install
```

```bash
npm run dev
```

Startet Worker (`http://localhost:8787`) und App (`http://localhost:5173`). Vite leitet `/api` an den Worker weiter.

```bash
npm test
```

```bash
npm run typecheck
```

### Store-Screenshots

Die Screenshots für App Store und Google Play zeigen die echte App, aber ohne Server: im Screenshot-Modus
(`app/shot.html`, nur im Dev-Server) steht die Uhr auf einem aufgezeichneten Moment, die API antwortet aus
`app/src/screenshots/data/scene.json`, der Gerätespeicher ist leer und das GPS sitzt im Zug. Um jede Szene kommt ein
Rahmen mit Überschrift auf Bahnpilot-Grün und einem iPhone, iPad oder Android-Gerät.

| Nr. | Szene  | Überschrift (`screenshots.*` in den Sprachdateien) | Was die App zeigt                                       |
| --- | ------ | -------------------------------------------------- | ------------------------------------------------------- |
| 1   | `find` | Wo ist dein Zug?                                   | Karte von Köln mit allen Fahrzeugen                     |
| 2   | `chat` | Geteiltes Leid ist halbes Leid                     | Chat an Bord der verspäteten S-Bahn                     |
| 3   | `live` | Check-in mit Live-Updates                          | Fahrt (Tab Reise): eingecheckt, Verspätung, Umstieg     |
| 4   | `gps`  | Verbesserte Positionsdaten über GPS                | Fahrt-Sheet mit „GPS“-Plakette, Kamera folgt dem Zug    |

Formate (`app/src/screenshots/formats.ts`): App Store iPhone 6,9" (1320×2868) und iPad 13" (2064×2752), Google Play
Phone (1080×1920) und Tablet 10" (1600×2560). Die Chatnachrichten sind die des Onboardings (`onboarding.chat.*`).

```bash
npm run dev            # dann http://localhost:5173/screenshots.html: alle Szenen, Format und Sprache wählbar
npm run screenshots    # alle Formate × Sprachen × Szenen als PNG nach store-screenshots/<store>/<format>/<lang>/
npm run screenshots -- --format iphone-6.9,android-phone --lang de --scene chat   # nur ein Teil
```

`npm run screenshots` nutzt einen laufenden Dev-Server oder startet einen eigenen. Es braucht einmalig
`npx playwright install chromium` (oder `CHROMIUM_PATH=…` für ein anderes Chromium) und Internet für die
Kartenkacheln. Die PNGs haben keinen Alphakanal, wie es beide Stores verlangen.

```bash
npm run screenshots:record                                         # neue Daten: Köln Hbf, jetzt
npm run screenshots:record -- --lat 52.525 --lon 13.369 --name Berlin
```

Nimmt Fahrzeuge und Bahnhöfe rund um den Punkt von `https://bahnpilot.com` auf und sucht eine S-Bahn oder einen
Regionalzug in der Nähe als Zug zum Einchecken, mit Umstieg am Ausstieg. Dieser Zug ist dann überall 12 min zu
spät, wie es der Chat sagt. Am besten tagsüber unter der Woche aufnehmen, dann ist die Karte voll.

## Deployment

### Web-App + API (ein Worker)

Der Worker liefert beides aus: unter `https://bahnpilot.com` die App, unter `/api/…` die API (Cloudflare Static
Assets aus `app/dist`). Die Domain hängt als Custom Domain am Worker (`routes` in `worker/wrangler.jsonc`, die Zone
`bahnpilot.com` muss im selben Cloudflare-Account liegen). Die alte Adresse `https://livetransit.<account>.workers.dev`
bleibt an (`workers_dev`), weil App-Builds von vor der Umbenennung noch dorthin sprechen; der Worker heißt deshalb
weiter `livetransit`. `USER_AGENT` nennt Transitous `https://bahnpilot.com` als Kontakt (Transitous bittet
API-Nutzer, sich zu identifizieren).

```bash
npm run deploy
```

Baut die App und deployt den Worker mit ihr. Statische Dateien kosten keine Worker-CPU. Ein Cache-Miss der API kostet
für eine Stadtkachel etwa 10 ms CPU; für echten Betrieb ist der Workers-Paid-Plan sinnvoll, der Free-Plan hat ein
CPU-Limit von 10 ms pro Request. Cache-Treffer kosten praktisch nichts.

### iOS / Android (Capacitor)

Voraussetzungen: Node ≥ 24, für iOS ein Mac mit Xcode, für Android Android Studio (JDK 21). Die Apps sprechen mit dem
deployten Worker (`https://bahnpilot.com`, `NATIVE_API_BASE` in `app/src/lib/api.ts`), es gibt
nichts einzutragen. Gegen einen anderen Worker testen: `VITE_API_BASE` in `app/.env` setzen (siehe `app/.env.example`).

```bash
npm -w app run ios
```

```bash
npm -w app run android
```

Baut die Web-App, synchronisiert sie samt Plugins in das native Projekt (`cap sync`) und öffnet Xcode bzw. Android
Studio. Die gebaute Web-App liegt nicht in Git: nach einem frischen Checkout, nach `npm install` und nach jeder Änderung
an der Web-App wieder so starten (oder `npm -w app run cap:sync`). `cap sync` lässt vom Social-Login-Plugin nur Google
in den Apps (`SocialLogin.providers` in `capacitor.config.ts`).

- **Berechtigungen:** Standort (Karte, Check-in), Benachrichtigungen (gefragt beim ersten Start einer Fahrt oder einem
  Check-in, sonst im Profil), auf iOS dazu Kamera und Fotos fürs Profilbild (das Dateifeld bietet
  dort „Foto aufnehmen“ an; ohne Kamera-Text stürzt die App dabei ab). Die iOS-Texte stehen auf Englisch in
  `Info.plist` und übersetzt in `app/ios/App/App/<sprache>.lproj/InfoPlist.strings`; `tests/native.test.ts` prüft,
  dass jede App-Sprache alle hat. `CFBundleLocalizations` nennt die vier Sprachen: Die Webview auf iOS meldet als
  Sprache nur eine, die die App selbst angibt, sonst Englisch.
- **Name:** Die Apps heißen Bahnpilot (früher livetransit). Der Android-Paketname ist `com.traummedia.livetransit`, die iOS-Bundle-ID
  bleibt `app.livetransit`; eine neue ID wäre im Store eine neue App und bräuchte neue OAuth-Clients. Auch die Speicherschlüssel auf dem Gerät
  (`livetransit.*`) bleiben, sonst wären Anmeldung, gemerkte Verbindungen und Einstellungen nach dem Update weg.
- **Ausrichtung:** Handys im Hochformat (wie die PWA), iPads drehen frei (große Android-Bildschirme ab Android 16 auch).
- **Systemleisten:** dunkle Symbole auf hellem Grund, im Dunkelmodus der App umgekehrt (`styleSystemBars` in `App.vue`);
  bis die App geladen ist, wie im System (`SystemBars` in `capacitor.config.ts`). Auf Android zeichnet die App randlos, die Abstände kommen aus `env(safe-area-inset-*)`.
- **Version:** iOS in Xcode beim Target „App“ (Version/Build), Android in `app/android/app/build.gradle`
  (`versionName`/`versionCode`). Für jeden Store-Upload den Build bzw. `versionCode` hochzählen.

**iOS veröffentlichen:** In Xcode beim Target „App“ unter „Signing & Capabilities“ das eigene Team wählen, dann
Product → Archive → Distribute App. `ITSAppUsesNonExemptEncryption` steht auf `false` (die App nutzt nur HTTPS), so
fragt App Store Connect nicht bei jedem Build nach der Exportkontrolle. `PrivacyInfo.xcprivacy` begründet Apple die
Nutzung von `UserDefaults` (Preferences); die Angaben unter „App-Datenschutz“ in App Store Connect (Standort beim
Check-in, Name, Bild und E-Mail bei Anmeldung, Chat-Nachrichten) trägt man dort selbst ein.

**Android veröffentlichen:** Einmal einen Upload-Schlüssel anlegen und daneben `app/android/keystore.properties`
(beides ignoriert Git, den Schlüssel gut aufheben):

```bash
cd app/android && keytool -genkeypair -v -keystore bahnpilot-upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
```

```properties
storeFile=bahnpilot-upload.jks
storePassword=…
keyAlias=upload
keyPassword=…
```

Danach baut `cd app/android && ./gradlew bundleRelease` ein signiertes `app/build/outputs/bundle/release/app-release.aab`
für die Play Console (ohne `keystore.properties` bleibt der Release-Build unsigniert). Damit die Google-Anmeldung in
der Store-Version klappt, braucht der App-Signaturschlüssel von Google einen eigenen Android-OAuth-Client (siehe
„Profil & Anmeldung mit Google“).

## Design

Ruhig und sachlich: gedeckte Farben auf neutralem Grau, flache Flächen mit dünnen Rahmen, Schrift Inter. Jedes
Verkehrsmittel hat eine feste Farbe – auf der Karte, im Badge und in der Halteliste gleich:

| Fernverkehr | Regio | S-Bahn | U-Bahn | Schwebebahn | Tram | Bus | Fernbus |
| --- | --- | --- | --- | --- | --- | --- | --- |
| rot | hellblau | grün | blau | türkis | orange | lila | gelb |

„Schwebebahn“ (englisch „Monorail“) sind die Einschienenbahnen: die Wuppertaler Schwebebahn, die H-Bahn in Dortmund,
der SkyTrain in Düsseldorf. Transitous liefert sie als Verkehrsmittel `OTHER`, unter dem auch Seltenes wie Aufzüge
landen kann. Seil- und Standseilbahnen zählen als Tram.
