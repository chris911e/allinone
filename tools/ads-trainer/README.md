# ADS-Trainer

Gemütlicher Lerntrainer für die mündliche ADS-Prüfung (HS26): alle 165 Fragen aus dem Katalog,
mit Musterlösung, Ergänzung und Beispiel. Läuft lokal, der Lernstand liegt in einer SQLite-Datei.
Zum Benutzen meldet man sich über den `pps-access-manager` an; jeder Benutzer hat seinen eigenen Lernstand.

## Starten

Braucht Node ≥ 22.18, [`uv`](https://docs.astral.sh/uv/) und Internet für die Anmeldung: Lokal läuft
sie über die Dev-Instanz des `pps-access-manager`, <https://oauth-dev.piffels.ch> (`PPS_URL`).

Einmalig einrichten:

1. Im [Dashboard](https://oauth-dev.piffels.ch/admin) unter **Projects** ein Projekt mit der Adresse
   `http://localhost:3000/callback` anlegen und die Client-ID kopieren.
2. `cp server/.env.example server/.env` und `PPS_CLIENT_ID` sowie `SESSION_SECRET` ausfüllen.

Dann:

```sh
cd tools/ads-trainer
npm install     # nur beim ersten Mal
npm start       # http://localhost:3000
```

Immer `localhost` verwenden, nicht `127.0.0.1`. Für eine andere Adresse `PORT` und `PUBLIC_URL` in
`server/.env` setzen und `<PUBLIC_URL>/callback` im Dashboard eintragen. Auf GitHub Pages läuft das Tool nicht, weil es den lokalen
Server braucht; dort erscheint nur ein Hinweis.

## Docker

Ein Image für alles: Der Server liefert auch die Seite aus. `.github/workflows/ads-trainer-image.yml`
baut es bei jeder Änderung auf `main` für amd64 und arm64 und veröffentlicht `ghcr.io/chris911e/ads-trainer`
mit den Tags `latest`, Commit-Hash und `0.0.<Anzahl Commits am Tool>`. Danach meldet der Workflow die Version
dem `helm`-Repo (Chart `ads-trainer`, `dev`), sofern das Secret `HELM_DISPATCH_TOKEN` in diesem Repo gesetzt ist.

Lokal bauen und starten (vorher `npm start` beenden, gleicher Port):

```sh
docker build -t ads-trainer .
docker run --rm -p 127.0.0.1:3000:3000 --env-file server/.env -v ads-trainer:/data ads-trainer
```

Das Volume hat einen eigenen Lernstand, getrennt von `server/data/ads.db`.

| Variable | |
| -------- | --- |
| `PPS_CLIENT_ID`, `SESSION_SECRET` | Pflicht |
| `PUBLIC_URL` | Adresse im Browser, z.B. `https://ads.example.ch`; `<PUBLIC_URL>/callback` im Dashboard eintragen |
| `PPS_URL` | Standard `https://oauth-dev.piffels.ch` |

Beim Betrieb zu beachten:

- `/data` braucht ein dauerhaftes Volume, das Benutzer 1000 beschreiben darf (Kubernetes: `fsGroup: 1000`).
- Nur eine Instanz, wegen SQLite (Kubernetes: `replicas: 1`, `strategy: Recreate`).
- Der Server antwortet nur auf den Host aus `PUBLIC_URL`. Health-Checks brauchen deshalb diesen `Host`-Header.
- Das Chart dafür liegt im `helm`-Repo unter `ads-trainer`.

## Was es kann

- **Alle Fragen:** zufällig durch alle 165 Fragen, bei jeder «Kann ich» oder «Kann ich nicht». Der Stand
  bleibt gespeichert, du kannst jederzeit aufhören und später weitermachen. Am Schluss nur die nicht
  gekonnten nochmals, oder von vorne.
- **Prüfung:** 6 zufällige Fragen aus verschiedenen Themen, 20 Minuten. Lösungen und Selbstbewertung
  erst am Schluss, mit Richtnote.
- **Wiederholen:** was heute fällig ist. Gekonnte Fragen kommen nach 1, 3, 7 und 14 Tagen wieder,
  nicht gekonnte sofort.
- **Nach Thema:** filtern nach Thema, Schwierigkeit und danach, ob du es kannst oder gemerkt hast.
- **Statistik:** Lernstand und Antworten pro Tag sowie die Noten der Prüfungen als Diagramme, für 14 Tage, 30 Tage oder alles.
- **Katalog:** alle Fragen und Antworten durchsuchen.
- Eigene Notizen, Fragen merken, letzte Bewertung rückgängig machen.

Tasten: `Leertaste` zeigt die Antwort, `←` kann ich nicht, `→` kann ich, `Z` rückgängig.

## Anmeldung

OAuth 2.0 mit PKCE, wie in `docs/connect-a-project.md` des `pps-access-manager` beschrieben. Das Tool
sieht nie ein Passwort und behält keine Tokens, nur die Benutzer-ID und den Namen in einem signierten Cookie.

- Wer nicht angemeldet ist, landet beim Öffnen sofort auf der Login-Seite.
- Ohne Anmeldung liefert `/api` nichts, auch keine Fragen. Rein darf jeder aktive Benutzer dort.
- Eine Sitzung dauert 12 Stunden (`SESSION_HOURS`). So lange kommt auch ein Benutzer noch hinein, der im
  `pps-access-manager` gesperrt wurde. Sofort alle abmelden: `SESSION_SECRET` ändern und neu starten.
- «Abmelden» beendet nur die Sitzung hier, nicht die im `pps-access-manager`.
- «This project is not known here»: `PPS_CLIENT_ID` stimmt nicht. «This redirect address is not allowed»:
  Die Adresse im Dashboard ist nicht genau `http://localhost:3000/callback`.

## Daten

- **Lernstand:** `server/data/ads.db` (nicht im Git), pro Benutzer-ID getrennt. Backup = Datei kopieren, Neuanfang = Datei löschen.
  Anderer Ort: `ADS_DB=/pfad/ads.db` in `server/.env`.
- **Fragen:** `server/src/ads_trainer/questions.toml`. `answer` ist die Musterlösung aus dem
  Excel (sprachlich geglättet, teils präzisiert), `more` und `example` sind ergänzt. Wo das Excel
  falsch oder lückenhaft war, steht unter `fix`, was geändert wurde. Nach Änderungen Server neu starten.

## Aufbau

```
index.html, styles/   Seite und Design
fonts/                Source Serif 4 (Titel, Fragen), Mona Sans (Text), Monaspace Neon (Code); SIL Open Font License
src/                  TypeScript-Frontend (logic.ts ohne DOM, charts.ts Diagramme, Rest Ansichten)
test/                 Tests für logic.ts
server/               FastAPI + SQLite (sqlite3 aus der Standardbibliothek), liefert auch die Seite aus
```

## Testen

```sh
npm run typecheck && npm test
cd server && uv run ruff check . && uv run mypy && uv run pytest -q
```
