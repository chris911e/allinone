# semester-tracker

Ruhiger Semester-Tracker für die ZHAW (oder jede Schule mit Notenskala 1–6) als
Ersatz für den alten Excel-Tracker. Pro Modul gibt es ein Wochenraster mit eigenen
Zeilen, dazu Vornoten, Statistiken und Prognosen. Alles läuft im Browser: Die Daten
bleiben in `localStorage`, die App funktioniert offline und ist als PWA installierbar.

Vanilla HTML/CSS/JS (ES-Module), keine Abhängigkeiten, kein Build-Schritt.
SheetJS wird nur für den Excel-Import nachgeladen (CDN).

## Start

```sh
cd tools/semester-tracker
npm start          # http://localhost:5173/
npm test           # Unit-Tests (node:test)
npm run size       # ausgelieferte Grösse (roh / gzip)
```

Node ≥ 20 genügt, `npm install` ist nicht nötig. Jeder andere statische Server
funktioniert auch (z. B. `python3 -m http.server`). Direkt per `file://` öffnen geht
nicht, weil Browser ES-Module dort blockieren.

## Build & Deploy

Es gibt keinen Build. Der Ordner ist die fertige Seite.

GitHub Pages: Der Workflow `.github/workflows/pages.yml` im Repo-Root lässt die Tests
laufen und veröffentlicht `tools/` bei jedem Push auf `main`. Einmalig unter
**Settings → Pages → Source** die Option **GitHub Actions** wählen. Danach liegt die App unter
`https://<user>.github.io/<repo>/semester-tracker/`.

Nach Änderungen an Dateien des App-Shells die Cache-Version in `sw.js` erhöhen.
Online lädt der Service Worker ohnehin immer zuerst vom Netz, der Cache dient nur
als Offline-Fallback.

## Bedienung

- **Zelle anklicken**: Abhak-Zellen schalten offen → ✓ → ✗ → offen. Noten-Zellen öffnen ein
  Eingabefeld, das Komma und Punkt akzeptiert und Werte von 1 bis 6 erlaubt.
- **Tastatur im Raster**: Pfeiltasten, Pos1/Ende, Leertaste/Enter zum Umschalten, Ziffern
  tippen direkt eine Note, Entf leert die Zelle. Tab im Notenfeld speichert und springt weiter.
- **Zeilen**: „+ Zeile“ unten in der Karte (Schnellauswahl oder Freitext, Typ Abhaken
  oder Note). Doppelklick auf den Namen benennt um. Das ⋯-Menü bietet Typ, aktive Wochen,
  Verschieben, Duplizieren und Entfernen. Umsortieren per Ziehen am Griff.
- **Module**: Über ⚙ bearbeitest du Name, ECTS, Farbe, Gewichtung, Prüfungsnote und
  Vornote-Regel (mit Vorschau). Das ⋯-Menü bietet Vorlage, Archivieren und Löschen,
  jeweils mit Rückgängig. Umsortieren per Ziehen am Griff oder mit den Pfeiltasten
  auf dem Griff.

## Rechenregeln

- Vornote je nach Regel: Durchschnitt, Bonus `(Ø + bonus) / divisor`, gewichtet oder
  manuell, immer auf 2 Stellen gerundet.
- Endnote = `w · Vornote + (1 − w) · Prüfung`, gerundet nach Einstellung (keine / 0.1 / 0.5).
  Ohne Vornote-Regel zählt nur die Prüfung.
- Semester-Schnitt ECTS-gewichtet, wenn alle Module ECTS haben, sonst ungewichtet (mit Hinweis).
- Quoten = ✓ / (✓ + ✗). Leere Zellen und Wochen ausserhalb der aktiven Wochen zählen nicht.
- Benötigte Prüfungsnote berücksichtigt die Rundung: Bei Rundung auf 0.5 reicht z. B. 3.75 für eine 4.
- Prognosen: Offene Bewertungen sind leere Zellen in den aktiven Wochen einer Noten-Zeile.
  Die Hochrechnung füllt sie mit dem bisherigen Schnitt, einem linearen Trend oder
  dem Minimum/Maximum (1/6). Ohne Gewichtung wird 30/70 angenommen und so angezeigt.

In den Startdaten sind bei GED-Kurztest und -Labor die geraden Wochen und bei DB/HM1
„Bewertet“ die Bewertungswochen als aktive Wochen gesetzt. Die Einträge selbst
entsprechen dem Excel.

## Struktur

```
index.html, manifest.webmanifest, sw.js, icons/
styles/tokens.css   Farben (hell/dunkel), Radien, Schatten
styles/app.css      Komponenten
src/model.js        Konstanten, Fabriken, Semesterwoche, Ampel
src/grades.js       Noten: parse, Rundung, Vornote-Regeln, Endnote, Schnitt   (rein)
src/stats.js        Quoten, Wochenverlauf, Streak, Rückstand, Notenstatistik (rein)
src/forecast.js     benötigte Prüfungsnote, Regression, Hochrechnungen      (rein)
src/ops.js          Zeilen-/Modul-/Semester-Operationen, Vorlagen
src/migrate.js      schemaVersion-Migrationen + Bereinigung von Importen
src/store.js        localStorage, Undo, Abos
src/io.js           JSON, CSV, Excel-Parser (SheetJS lazy)
src/seed.js         Startdaten HS26
src/ui/*            Ansichten, Dialoge, Menüs, SVG-Diagramme, Toasts
test/*.test.js      node:test
scripts/            Dev-Server, Grössenmessung, Icon-Generator
```

## Datenformat

```
{ schemaVersion, activeSemesterId, settings, semesters: Semester[], templates: Template[] }
```

`Semester`, `Module`, `Row` und `VornoteRule` sind wie in der Spezifikation aufgebaut.
Zusätzlich gibt es `archived` am Semester und `collapsed` am Modul. Bei einer
Schemaänderung kommt in `src/migrate.js` ein neuer Schritt `MIGRATIONS[n]` dazu, und
`SCHEMA_VERSION` wird erhöht. Importe und gespeicherte Daten laufen immer durch
`migrate()` und `sanitize()`.
