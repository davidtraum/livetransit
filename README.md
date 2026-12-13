# livetransit

Züge, S-/U-Bahnen, Trams und Busse live auf der Karte – und jedes Fahrzeug einzeln verfolgen.

- **Hauptbildschirm:** Vollbildkarte mit allen Fahrzeugen, Suchzeile (Haltestellen, Orte, Linien) und GPS-Button
- **Live-Tracking:** Fahrzeug antippen → Sheet mit Ziel, Verspätung, Halteliste; „Live verfolgen“ hält die Kamera auf dem Fahrzeug.
  Eine Plakette zeigt, woher die Position kommt: „GPS“ (eingecheckte Fahrgäste teilen ihren Standort) oder „Geschätzt“
  (alles aus der API); antippen erklärt sie und sagt, ob mit Echtzeitdaten oder nur nach Fahrplan geschätzt wird
- **Bahnhöfe & Haltestellen:** ab Zoom 12 Bahnhöfe, weiter reingezoomt auch Bus- und Tramhalte. Antippen (oder in der Suche
  wählen) → Sheet mit Verkehrsmitteln, Linien und den nächsten Abfahrten/Ankünften inkl. Verspätung und Gleis; eine Zeile
  antippen öffnet die Fahrt
- **Filter:** Verkehrsmittel ein-/ausblenden (wird gespeichert)
- **Verbindungen (zweiter Tab):** Start und Ziel eingeben wie in der Bahn-App, Verbindungen mit Echtzeit, Gleisen und
  Umstiegen; Züge, die schon unterwegs sind, öffnen mit einem Tipp die Live-Ansicht auf der Karte; bei der Stationswahl gibt es
  neben „Mein Standort“ auch „Haltestellen in der Nähe“ (bis 2 km, nach Entfernung sortiert, aus denselben
  Stations-Kacheln wie die Karte)
- **Chat an Bord:** Wer eingecheckt ist, chattet mit den anderen im selben Fahrzeug. Anstößige Namen und Nachrichten
  lehnt der Server ab (geprüft mit Jev von TypeSafe)

## Aufbau

```
shared/   Typen + Logik, die Worker und App teilen (Polyline-Codec, Interpolation, Kachel-Mathe)
worker/   Cloudflare Worker: holt, verdichtet und cached Fahrzeugdaten
app/      Vue 3 + TypeScript + Vite + Capacitor (iOS/Android), Karte mit MapLibre GL
tests/    Vitest-Tests für shared/ und die Worker-Transformationen
```

### Datenquellen

| Was | Woher |
| --- | --- |
| Fahrzeuge, Fahrten, Haltestellen, Abfahrten/Ankünfte, Suche | [Transitous](https://transitous.org) (öffentliche MOTIS-Instanz, europaweit, GTFS + Echtzeit) |
| Kartenkacheln | [OpenFreeMap](https://openfreemap.org) (OpenStreetMap), Style „Positron“, zur Laufzeit aufgehellt |

Wichtig: Die Positionen sind **aus Fahrplan- und Echtzeitdaten interpoliert** (Abfahrt/Ankunft je Halt inkl. Verspätung,
entlang der echten Streckengeometrie). Es sind keine GPS-Positionen der Fahrzeuge. Ohne Echtzeitdaten zeigt die App
„Fahrplan“ statt einer Verspätung. In den Fahrtdetails heißt jede Position aus der API deshalb „Geschätzt“, auch mit
Echtzeitdaten. GPS gibt es nur, wenn jemand an Bord eingecheckt ist und seinen Standort teilt; dann ersetzt er die
berechnete Position.

### Worker-API

| Endpoint | Inhalt | Cache |
| --- | --- | --- |
| `GET /api/vehicles/{z}/{x}/{y}` | Fahrzeuge einer Kachel (z = 5, 7 oder 10) für die nächsten 4 Minuten | 60-s-Zeitfenster |
| `GET /api/trip?id=…` | Eine Fahrt mit allen Halten und Streckenabschnitten (Live-Tracking) | 15–30 s |
| `GET /api/geocode?q=…&lat=…&lon=…` | Haltestellen/Orte, Haltestellen zuerst, Dubletten entfernt | 1 Tag |
| `GET /api/stops/12/{x}/{y}` | Bahnhöfe/Haltestellen einer z12-Kachel, Steige und Feeds je Station zusammengefasst | 1 Tag |
| `GET /api/stop?id=…` | Station mit Verkehrsmitteln und Linien | 1 Tag |
| `GET /api/stoptimes?id=…&kind=departures\|arrivals&cursor=…` | Nächste 40 Abfahrten bzw. Ankünfte; `cursor` blättert weiter | 30-s-Zeitfenster |
| `GET /api/plan?from=…&to=…&time=…&arriveBy=1&cursor=…` | Verbindungen von A nach B (Haltestellen-ID oder `lat,lon`); `cursor` blättert früher/später | 60 s, minutengenau |
| `GET /api/health` | Serverzeit (die App korrigiert damit falsch gehende Geräteuhren) | – |
| `GET /api/chat?trip=…&after=…` | Chat eines Fahrzeugs: Nachrichten nach Nummer `after` (höchstens die letzten 100) | – |
| `POST /api/chat` | Nachricht senden (`trip`, `device`, `name`, `text`); 422 mit `fields`, wenn Name oder Text anstößig ist | – |
| `POST /api/chat/name` | Anzeigenamen vorab prüfen lassen | – |

**Wie das Caching funktioniert:** Fahrzeuge werden pro Slippy-Map-Kachel und 60-Sekunden-Zeitfenster abgefragt. Alle
Clients, die im selben Fenster dieselbe Gegend ansehen, bekommen dieselbe Antwort. Zwei Stufen: In-Memory pro Isolate
(inkl. Zusammenlegen gleichzeitiger Anfragen) und der Edge-Cache von Cloudflare (Cache API, pro Rechenzentrum).
Die Kachelstufe bestimmt, welche Verkehrsmittel kommen: z5 nur Fernverkehr und Fernbusse, z7 zusätzlich Regio und S-Bahn,
z10 alles. Lange Abschnitte (z. B. ICE Frankfurt → Köln) werden auf das Zeitfenster gekürzt, das spart ~75 % Daten.

Die App bekommt pro Fahrzeug die Streckenstücke der nächsten Minuten und rechnet die Position jedes Frames selbst aus.
So bewegen sich die Fahrzeuge flüssig, obwohl nur einmal pro Minute geladen wird.

**Rücksicht auf Transitous:** Transitous ist ein kostenloser Community-Dienst und antwortet auf Lastspitzen mit
HTTP 429. Der Worker ruft deshalb höchstens 3 Anfragen gleichzeitig ab, pausiert nach einem 429 (Dauer aus
`Retry-After`, sonst 20 s), merkt sich Fehler 10 s lang und liefert währenddessen die letzte gute Kachel aus. Die
App lädt höchstens 4 Kacheln parallel, Bildmitte zuerst, und hält bei `503 + Retry-After` komplett inne.

### Chat an Bord

Wer in ein Fahrzeug eingecheckt ist, kann mit den anderen Eingecheckten chatten: über das Sprechblasen-Symbol im Badge
„Mein Zug“ oder den Button „Chat“ im Fahrzeug-Sheet.

- **Name:** Beim ersten Öffnen fragt die App nach einem Anzeigenamen (2–24 Zeichen). Der Server prüft ihn, die App
  speichert ihn mit Capacitor Preferences (im Browser landet das im localStorage). „Name ändern“ fragt neu.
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

### Sprachen (i18n)

Die App spricht Deutsch, Englisch, Polnisch und Italienisch ([vue-i18n](https://vue-i18n.intlify.dev)). Die Sprache folgt
automatisch der Browser- bzw. Gerätesprache (`navigator.languages`, erste passende gewinnt); alle anderen Sprachen bekommen Englisch.

- Texte: `app/src/i18n/de.ts` (Quelle), `en.ts`, `pl.ts` und `it.ts` (gleiche Schlüssel, per Typ und Test erzwungen)
- Polnisch hat eine Pluralform mehr (`app/src/i18n/plural.ts`): „1 przesiadka | 2 przesiadki | 5 przesiadek“ statt
  „1 Umstieg | 2 Umstiege“, mit eigenem Text für null davor
- In Komponenten `const { t } = useI18n()`, in Composables/Helfern `t` aus `@/i18n`
- Zeiten, Daten und Zahlen werden passend zur Sprache formatiert (`intlLocale`, `formatDistance`, `formatNumber`)
- Haltestellen- und Zielnamen kommen weiter von Transitous und werden nicht übersetzt

## Entwicklung

Voraussetzung: Node ≥ 22.19.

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

## Deployment

### Web-App + API (ein Worker)

Der Worker liefert beides aus: unter `https://livetransit.<account>.workers.dev` die App, unter `/api/…` die API
(Cloudflare Static Assets aus `app/dist`). Vorher in `worker/wrangler.jsonc` bei `USER_AGENT` eine Kontakt-URL
eintragen (Transitous bittet API-Nutzer, sich zu identifizieren).

```bash
npm run deploy
```

Baut die App und deployt den Worker mit ihr. Statische Dateien kosten keine Worker-CPU. Ein Cache-Miss der API kostet
für eine Stadtkachel etwa 10 ms CPU; für echten Betrieb ist der Workers-Paid-Plan sinnvoll, der Free-Plan hat ein
CPU-Limit von 10 ms pro Request. Cache-Treffer kosten praktisch nichts.

### iOS / Android (Capacitor)

`app/.env.example` nach `app/.env` kopieren und `VITE_API_BASE` auf den deployten Worker setzen. Dann:

```bash
npm -w app run ios
```

```bash
npm -w app run android
```

Baut die Web-App, synchronisiert sie in das native Projekt und öffnet Xcode bzw. Android Studio. Die
Standortberechtigung ist in `Info.plist` und `AndroidManifest.xml` eingetragen.

## Design

Hell, rund, kräftige Farben, Buttons mit „3D“-Unterkante, Schrift Nunito. Jedes Verkehrsmittel hat eine feste Farbe –
auf der Karte, im Badge und in der Halteliste gleich:

| Fernverkehr | Regio | S-Bahn | U-Bahn | Schwebebahn | Tram | Bus | Fernbus |
| --- | --- | --- | --- | --- | --- | --- | --- |
| rot | hellblau | grün | blau | türkis | orange | lila | gelb |

„Schwebebahn“ (englisch „Monorail“) sind die Einschienenbahnen: die Wuppertaler Schwebebahn, die H-Bahn in Dortmund,
der SkyTrain in Düsseldorf. Transitous liefert sie als Verkehrsmittel `OTHER`, unter dem auch Seltenes wie Aufzüge
landen kann. Seil- und Standseilbahnen zählen als Tram.
