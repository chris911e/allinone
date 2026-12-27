# semester-tracker

Ruhiger Semester-Tracker für die ZHAW (oder jede Schule mit Notenskala 1–6) als
Ersatz für den alten Excel-Tracker. Pro Modul gibt es ein Wochenraster mit eigenen
Zeilen, dazu Vornoten, Statistiken und Prognosen. Die Daten liegen auf einem eigenen
Server (PostgreSQL, siehe unten), ohne den die App nicht startet. `localStorage` ist die
Offline-Kopie: einmal verbunden, funktioniert die App auch offline. Als PWA installierbar.

TypeScript, mit `tsc` zu ES-Modulen für den Browser kompiliert (`dist/`). Kein Bundler,
keine Laufzeit-Abhängigkeiten. SheetJS wird nur für den Excel-Import nachgeladen (CDN).

## Start

```sh
cd tools/semester-tracker
npm install        # einmalig: TypeScript
npm start          # kompiliert laufend (tsc --watch) und startet http://localhost:5173/
npm run typecheck  # Typprüfung
npm test           # Unit-Tests (node:test, laufen direkt auf den .ts-Dateien)
npm run build      # src/*.ts → dist/*.js
npm run size       # ausgelieferte Grösse (roh / gzip), nach dem Build
```

Node ≥ 22.18 (führt TypeScript-Tests und -Skripte direkt aus). Für `npm test` ist
`npm install` nicht nötig. Nach `npm run build` funktioniert auch jeder andere statische
Server (z. B. `python3 -m http.server`). Direkt per `file://` öffnen geht nicht, weil
Browser ES-Module dort blockieren.

## Build & Deploy

`npm run build` kompiliert `src/` nach `dist/` (nur die Typen fallen weg, sonst bleibt der
Code gleich). `dist/` ist nicht im Git, sondern wird beim Deploy gebaut.

GitHub Pages: Der Workflow `.github/workflows/pages.yml` im Repo-Root prüft die Typen,
lässt die Tests laufen, baut und veröffentlicht `tools/` bei jedem Push auf `main`. Einmalig unter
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

## Erster Start

Zuerst verlangt die App URL und Token des Servers (siehe „Server“). Danach startet sie leer:
ein Semester ohne Module, benannt und datiert nach dem laufenden ZHAW-Semester (HS ab
Kalenderwoche 38, FS ab KW 8; anpassbar unter Einstellungen). Module legst du über „Erstes Modul anlegen“ an, oder du importierst deinen alten Excel-Tracker bzw. ein
JSON-Backup (Einstellungen → Daten). „Alles löschen und neu anfangen“ setzt jederzeit auf
diesen leeren Stand zurück (mit Rückfrage und Rückgängig).

## Server (Pflicht)

Im Ordner `server/` liegt ein kleiner Server (PostgreSQL + Python-API, per Docker Compose).
Einrichten: siehe [`server/README.md`](server/README.md). Beim ersten Öffnen fragt die App nach
URL und Token. Bereits im Browser gespeicherte Daten werden auf einen leeren Server hochgeladen
(und lassen sich dort vorher als JSON exportieren). Danach wird jede Änderung nach etwa einer Sekunde
übertragen; offline wird lokal weitergespeichert und später nachgeholt. Der Punkt oben rechts
zeigt den Status (grün = synchronisiert, Klick = jetzt synchronisieren). Haben zwei Geräte
gleichzeitig geändert, fragt die App, welcher Stand gelten soll; nichts wird stillschweigend
überschrieben.

## Struktur

```
index.html, manifest.webmanifest, sw.js, icons/
styles/tokens.css   Farben (hell/dunkel), Radien, Schatten
styles/app.css      Komponenten
src/types.ts        Typen (State, Semester, Module, Row, VornoteRule …)
src/model.ts        Konstanten, Fabriken, Semesterwoche, Ampel
src/grades.ts       Noten: parse, Rundung, Vornote-Regeln, Endnote, Schnitt   (rein)
src/stats.ts        Quoten, Wochenverlauf, Streak, Rückstand, Notenstatistik (rein)
src/forecast.ts     benötigte Prüfungsnote, Regression, Hochrechnungen      (rein)
src/ops.ts          Zeilen-/Modul-/Semester-Operationen, Vorlagen
src/migrate.ts      schemaVersion-Migrationen + Bereinigung von Importen
src/store.ts        localStorage, Undo, Abos
src/sync.ts         Server-Sync (Versionen, Konflikte, offline nachholen)
src/io.ts           JSON, CSV, Excel-Parser (SheetJS lazy)
src/seed.ts         leerer Startzustand (aktuelles Semester ohne Module)
src/ui/*            Ansichten, Dialoge, Menüs, SVG-Diagramme, Toasts
test/*.test.ts      node:test
test/fixtures/      Beispieldaten für die Tests (der alte Excel-Tracker HS26)
scripts/            Dev-Server (+ tsc --watch), Grössenmessung, Icon-Generator
dist/               Build-Ausgabe (nicht im Git)
server/             Server mit Datenbank (Python/uv, PostgreSQL, Docker Compose)
```

## Datenformat

```
{ schemaVersion, activeSemesterId, settings, semesters: Semester[], templates: Template[] }
```

`Semester`, `Module`, `Row` und `VornoteRule` sind in `src/types.ts` definiert.
Zusätzlich gibt es `archived` am Semester und `collapsed` am Modul. Bei einer
Schemaänderung kommt in `src/migrate.ts` ein neuer Schritt `MIGRATIONS[n]` dazu, und
`SCHEMA_VERSION` wird erhöht. Importe und gespeicherte Daten laufen immer durch
`migrate()` und `sanitize()`.
