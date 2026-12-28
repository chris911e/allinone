# AE-Trainer

Vokabeltrainer für Academic English (SW1 bis SW13), Deutsch → Englisch: 107 Wörter mit Beispielsätzen und
17 Diagramm- und Linientypen mit Abbildungen. Läuft lokal, der Lernstand liegt in einer SQLite-Datei.
Zum Benutzen meldet man sich über den `pps-access-manager` an; jeder Benutzer hat seinen eigenen Lernstand.

## Starten

Braucht Node ≥ 22.18, [`uv`](https://docs.astral.sh/uv/) und Internet für die Anmeldung: Lokal läuft
sie über die Dev-Instanz des `pps-access-manager`, <https://oauth-dev.piffels.ch> (`PPS_URL`).

Einmalig einrichten:

1. Im [Dashboard](https://oauth-dev.piffels.ch/admin) unter **Projects** ein Projekt mit der Adresse
   `http://localhost:3001/callback` anlegen und die Client-ID kopieren.
2. `cp server/.env.example server/.env` und `PPS_CLIENT_ID` sowie `SESSION_SECRET` ausfüllen.

Dann:

```sh
cd tools/ae-trainer
npm install     # nur beim ersten Mal
npm start       # http://localhost:3001
```

Immer `localhost` verwenden, nicht `127.0.0.1`. Für eine andere Adresse `PORT` und `PUBLIC_URL` in
`server/.env` setzen und `<PUBLIC_URL>/callback` im Dashboard eintragen. Auf GitHub Pages läuft das Tool nicht, weil es den lokalen
Server braucht; dort erscheint nur ein Hinweis.

## Docker

Ein Image für alles: Der Server liefert auch die Seite aus. `.github/workflows/ae-trainer-image.yml`
baut es bei jeder Änderung auf `main` für amd64 und arm64 und veröffentlicht `ghcr.io/chris911e/ae-trainer`
mit den Tags `latest`, Commit-Hash und `0.0.<Anzahl Commits am Tool>`. Danach meldet der Workflow die Version
dem `helm`-Repo (Chart `ae-trainer`, `dev`), sofern das Secret `HELM_DISPATCH_TOKEN` in diesem Repo gesetzt ist.

Lokal bauen und starten (vorher `npm start` beenden, gleicher Port):

```sh
docker build -t ae-trainer .
docker run --rm -p 127.0.0.1:3001:3001 --env-file server/.env -v ae-trainer:/data ae-trainer
```

Das Volume hat einen eigenen Lernstand, getrennt von `server/data/ae.db`.

| Variable | |
| -------- | --- |
| `PPS_CLIENT_ID`, `SESSION_SECRET` | Pflicht |
| `PUBLIC_URL` | Adresse im Browser, z.B. `https://ae.example.ch`; `<PUBLIC_URL>/callback` im Dashboard eintragen |
| `PPS_URL` | Standard `https://oauth-dev.piffels.ch` |

Beim Betrieb zu beachten:

- `/data` braucht ein dauerhaftes Volume, das Benutzer 1000 beschreiben darf (Kubernetes: `fsGroup: 1000`).
- Nur eine Instanz, wegen SQLite (Kubernetes: `replicas: 1`, `strategy: Recreate`).
- Der Server antwortet nur auf den Host aus `PUBLIC_URL`. Health-Checks brauchen deshalb diesen `Host`-Header.
- Das Chart dafür liegt im `helm`-Repo unter `ae-trainer`.

## Was es kann

- **Nach Semesterwoche lernen:** Karteikarten, Deutsch vorne, Englisch hinten, mit verwandten Wörtern und
  betonten Silben. Beim ersten Mal in der Reihenfolge des PDF, bei jedem Wiederholen neu gemischt. Der Stand
  bleibt gespeichert, du kannst jederzeit aufhören und später weitermachen.
- **Anwendung:** Bei jedem Wort mit Beispielsatz setzt du die passende Form in den Satz ein. Wird separat
  gespeichert und ändert nicht, wann das Wort wieder fällig ist.
- **Quiz:** Semesterwochen, Fragearten (Eintippen, Auswählen, Anwendung), Anzahl und Auswahl der Wörter einstellen.
  Wird automatisch korrigiert, die Resultate bleiben gespeichert. Bei einem Synonym hilft «War doch richtig».
- **Heute fällig:** Gekonnte Wörter kommen nach 1, 3, 7 und 14 Tagen wieder, nicht gekonnte sofort.
- **Statistik:** Lernstand und Antworten pro Tag sowie die Quiz-Resultate als Diagramme, für 14 Tage, 30 Tage oder alles.
- **Wörter:** alles durchsuchen. Dazu eigene Notizen, Wörter merken, letzte Bewertung rückgängig machen.

Tasten: `Leertaste` dreht die Karte, `←` kann ich nicht, `→` kann ich, `Z` rückgängig. Im Quiz `1` bis `4` und `Enter`.

Beim Eintippen zählen `to`, `a`, `the`, `sth`, `sb`, Gross-/Kleinschreibung und Bindestriche nicht. In den Lücken der
Beispielsätze zählt die genaue Form.

## Anmeldung

OAuth 2.0 mit PKCE, wie in `docs/connect-a-project.md` des `pps-access-manager` beschrieben. Das Tool
sieht nie ein Passwort und behält keine Tokens, nur die Benutzer-ID und den Namen in einem signierten Cookie.

- Wer nicht angemeldet ist, landet beim Öffnen sofort auf der Login-Seite.
- Ohne Anmeldung liefert `/api` nichts, auch keine Wörter. Rein darf jeder aktive Benutzer dort.
- Eine Sitzung dauert 12 Stunden (`SESSION_HOURS`). So lange kommt auch ein Benutzer noch hinein, der im
  `pps-access-manager` gesperrt wurde. Sofort alle abmelden: `SESSION_SECRET` ändern und neu starten.
- «Abmelden» beendet nur die Sitzung hier, nicht die im `pps-access-manager`.
- «This project is not known here»: `PPS_CLIENT_ID` stimmt nicht. «This redirect address is not allowed»:
  Die Adresse im Dashboard ist nicht genau `http://localhost:3001/callback`.

## Daten

- **Lernstand:** `server/data/ae.db` (nicht im Git), pro Benutzer-ID getrennt. Backup = Datei kopieren, Neuanfang = Datei löschen.
  Anderer Ort: `AE_DB=/pfad/ae.db` in `server/.env`.
- **Wörter:** `server/src/ae_trainer/vocabulary.toml`, aus «AE SW1-13 Complete Vocabulary.pdf» übernommen; das Format
  steht oben in der Datei. Für SW4 und SW9 gibt es dort keine Wörter. Die deutschen Begriffe zu den Diagrammen und
  Linien sind ergänzt, das PDF hat dort nur Englisch. Nach Änderungen Server neu starten.

## Aufbau

```
index.html, styles/   Seite und Design
fonts/                Source Serif 4 (Titel, Wörter), Mona Sans (Text), Monaspace Neon (Tasten); SIL Open Font License
src/                  TypeScript-Frontend (logic.ts ohne DOM, figures.ts Abbildungen, charts.ts Diagramme, Rest Ansichten)
test/                 Tests für logic.ts
server/               FastAPI + SQLite (sqlite3 aus der Standardbibliothek), liefert auch die Seite aus
```

## Testen

```sh
npm run typecheck && npm test
cd server && uv run ruff check . && uv run ruff format --check . && uv run mypy && uv run pytest -q
```
