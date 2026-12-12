# CLAUDE.md

## Texte: immer in alle Sprachen übersetzen

- Jeder neue oder geänderte Text der App wird im selben Change in alle unterstützten Sprachen übersetzt – derzeit
  Deutsch (`app/src/i18n/de.ts`, Quelle), Englisch (`en.ts`), Polnisch (`pl.ts`) und Italienisch (`it.ts`).
- Keine hartkodierten Texte in Komponenten oder Composables: immer einen Schlüssel anlegen und über `t(...)` ausgeben.
- Nicht auf den Fallback auf Deutsch verlassen; Pluralformen pro Sprache vollständig angeben (Polnisch hat mehr Formen,
  siehe `app/src/i18n/plural.ts`).
- Kommt eine neue Sprache dazu, werden alle bestehenden Texte mitübersetzt und diese Liste ergänzt.

## Workflow: Push

- Jeder fertige Change wird auf `main` gepusht.
- Vor dem Push: `npm run typecheck` und `npm test` ausführen; nur pushen, wenn beides grün ist.
