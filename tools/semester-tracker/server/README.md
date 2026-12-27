# semester-tracker: Sync-Server

Server des Semester-Trackers: Die App braucht ihn, und alle Geräte haben so dieselben Daten.
PostgreSQL speichert die Daten, eine kleine Python-API (FastAPI, mit `uv` verwaltet) liefert
sie aus. Die App bleibt offline-fähig: `localStorage` ist die Offline-Kopie, der Server die
Quelle der Wahrheit. Ohne verbundenen Server zeigt die App nur den Verbindungsbildschirm.

## Start

Zuerst eine Datei `.env` in diesem Ordner anlegen (wird nie committet). Jedes Secret mit
`openssl rand -hex 32` erzeugen:

```sh
POSTGRES_PASSWORD=...        # Postgres-Superuser, nur im db-Container
TRACKER_OWNER_PASSWORD=...   # Schema-Besitzer, nur für den migrate-Dienst
TRACKER_APP_PASSWORD=...     # eingeschränkte Rolle der API
API_TOKEN=...                # das Token für die App, mind. 32 Zeichen
CORS_ORIGINS=http://localhost:5173,https://chris911e.github.io

# optional: API_PORT=8000, LOG_LEVEL=INFO, HISTORY_KEEP=50, FORWARDED_ALLOW_IPS=127.0.0.1
```

Dann:

```sh
cd tools/semester-tracker/server
docker compose up -d --build
curl http://127.0.0.1:8000/api/health    # {"status":"ok"}
```

Dann die App öffnen, auf dem Verbindungsbildschirm die URL (`http://localhost:8000`) und den
`API_TOKEN` aus der `.env` eintragen, **Verbinden**. Hat der Server schon Daten (zweites
Gerät), fragt die App, welche gelten sollen. „Serverdaten übernehmen“ sichert die lokalen
Daten vorher unter `semester-tracker:backup` im Browser.

Compose startet drei Dienste:

| Dienst    | Was                                                                                   |
| --------- | ------------------------------------------------------------------------------------- |
| `db`      | PostgreSQL 18. Nur im internen Netz, kein Port nach aussen. Daten im Volume `db-data`. |
| `migrate` | Läuft einmal beim Start, legt das Schema an bzw. aktualisiert es, und beendet sich.    |
| `api`     | Die API auf `127.0.0.1:8000` (nur lokal erreichbar). Startet erst nach `migrate`.      |

## Von anderen Geräten / von GitHub Pages aus

Die App auf GitHub Pages läuft unter `https://`. Der Browser erlaubt von dort nur Anfragen an
`https://`-Server (Ausnahme: `http://localhost`, und auch das nicht in jedem Browser), und die
App lehnt `http://` ausser für localhost sowieso ab, weil das Token sonst im Klartext reist.
Für andere Geräte braucht die API also HTTPS, z. B.:

- **Tailscale** (am einfachsten, nur im eigenen Netz): `tailscale serve --bg 8000` →
  `https://<rechner>.<tailnet>.ts.net`
- **Caddy** als Reverse Proxy mit eigener Domain (holt das Zertifikat selbst)
- **Cloudflare Tunnel**

Die Origin der App (nur Schema + Host, ohne Pfad, z. B. `https://chris911e.github.io`) muss
in `CORS_ORIGINS` stehen. Danach `docker compose up -d` (die API wird neu erstellt).

### Hinter einem Proxy

Nach zehn falschen Tokens (`AUTH_MAX_FAILURES`) innerhalb von fünf Minuten sperrt die API die
Absender-IP für den Rest des Fensters (HTTP 429). Durch Dockers Port-Weiterleitung sieht die
API aber für alle Anfragen dieselbe IP, die Sperre gilt dann also für alle (auch für dich).
Das ist bewusst die sichere Richtung. Wer einen Reverse Proxy davor hat, kann dessen Adresse
in `FORWARDED_ALLOW_IPS` eintragen; dann zählt die echte Client-IP aus `X-Forwarded-For`.

## Sicherheit

- **Token**: Jede Anfrage an `/api/state` braucht `Authorization: Bearer <API_TOKEN>`
  (mind. 32 Zeichen, die API startet sonst nicht). Vergleich in konstanter Zeit, das Token
  erscheint nie in Logs. Fehlversuche werden pro IP gedrosselt (siehe oben).
- **Datenbank-Rollen**: `postgres` (Superuser) nur im db-Container, `tracker_owner` besitzt das
  Schema und wird nur von `migrate` benutzt, `tracker_app` (die API) darf nur Zeilen lesen und
  schreiben, keine Tabellen ändern oder löschen.
- **Validierung**: Jeder gespeicherte Stand wird streng geprüft (unbekannte Felder, falsche
  Typen, Noten ausserhalb 1–6, kaputte Verweise → 422), und das Schema prüft dasselbe nochmal
  mit Constraints. Max. 1 MiB pro Anfrage (413).
- **Fehler**: Antworten enthalten nur Code, Meldung und `request_id`, nie Stacktraces, SQL oder
  die gesendeten Daten. Die `request_id` steht auch im Log.
- **CORS**: nur die exakten Origins aus `CORS_ORIGINS`, keine Cookies.
- **Container**: läuft als Nicht-Root, Dateisystem schreibgeschützt, keine Linux-Capabilities,
  `no-new-privileges`, Speicherlimit. Die Datenbank hängt nur am internen Netz.
- **Docs** (`/api/docs`) sind aus; mit `ENABLE_DOCS=true` einschaltbar.
- Das Token liegt im Browser in `localStorage`. Wer JavaScript in der Seite ausführen kann,
  kommt daran (gilt für die Noten genauso). Die App setzt Daten nie als HTML ein.

**Secrets ändern**: `API_TOKEN` in `.env` ändern und `docker compose up -d`; danach in jeder App
neu verbinden. Die Datenbank-Passwörter werden nur beim allerersten Start (leeres Volume)
gesetzt. Später ändern: `.env` anpassen und
`docker compose exec db psql -U postgres -d tracker -c "ALTER ROLE tracker_app PASSWORD '…'"`
(bzw. `tracker_owner`), dann `docker compose up -d`.

## Logs

Eine JSON-Zeile pro Ereignis auf stdout, mit `request_id`:

```sh
docker compose logs -f api
```

Pro Anfrage eine Zeile (Methode, Pfad ohne Query, Status, Dauer, Client-IP), dazu
`state saved` (Version, Anzahl Semester/Module) und Warnungen bei Fehlversuchen.
Inhalte (Noten, Modulnamen) und Tokens werden nie geloggt. `LOG_LEVEL` in `.env`.

## Backup & Verlauf

Die letzten 50 gespeicherten Stände (`HISTORY_KEEP`) liegen als JSON in der Tabelle
`state_history`. Ein komplettes Backup:

```sh
docker compose exec db pg_dump -U postgres tracker > backup.sql
```

Einen alten Stand zurückholen: als JSON aus `state_history` exportieren und in der App über
**Import JSON** laden (wird dann normal synchronisiert).

## API

| Methode | Pfad          | Auth | Antwort                                                                 |
| ------- | ------------- | ---- | ----------------------------------------------------------------------- |
| GET     | `/api/health` | nein | `{"status":"ok"}` oder 503                                              |
| GET     | `/api/state`  | ja   | `{"version": n, "state": {...}}`, leer: `{"version": 0, "state": null}` |
| PUT     | `/api/state`  | ja   | Body `{"version": n, "state": {...}}` → `{"version": n+1}`              |

`version` im PUT ist der Stand, auf dem die Änderung beruht. Hat inzwischen ein anderes Gerät
gespeichert, antwortet der Server mit **409** `version_conflict` (inkl. `current_version`) und
ändert nichts. Fehler sehen immer so aus:
`{"error": {"code": "...", "message": "...", "request_id": "..."}}`.

## Entwicklung

```sh
uv sync                    # .venv mit allen Abhängigkeiten
uv run ruff check . && uv run ruff format --check .
uv run mypy                # strict
uv run pytest              # ohne Datenbank: nur Modell-Tests, DB-Tests werden übersprungen

# alle Tests, mit Wegwerf-PostgreSQL:
docker run -d --rm --name tracker-test-pg -e POSTGRES_PASSWORD=test -p 127.0.0.1:55432:5432 postgres:18-alpine
TEST_PG_ADMIN_URL=postgresql://postgres:test@127.0.0.1:55432/postgres uv run pytest
docker stop tracker-test-pg
```

Die DB-Tests legen eine eigene Datenbank `tracker_test` an, mit denselben Rollen und
Migrationen wie in Produktion, und laufen als `tracker_app`. CI (`pages.yml`, Job `api`)
macht dasselbe; schlägt etwas fehl, wird nicht deployt. Der Ordner `server/` wird nicht auf
GitHub Pages veröffentlicht.

**Schema ändern**: neue Datei `src/tracker_api/migrations/0002_….sql` anlegen, bestehende nie
ändern (die Prüfsumme wird kontrolliert, `migrate` bricht sonst ab). Ändert sich die Form der
App-Daten (`schemaVersion`), müssen `models.py`, `repository.py`, eine Migration und
`tests/fixtures/state.json` mitziehen.

## Struktur

```
compose.yaml, Dockerfile     (.env: selbst anlegen, siehe Start)
db/init/                  Rollen anlegen (läuft nur beim ersten Start der Datenbank)
src/tracker_api/
  app.py                  Routen, CORS, Lebenszyklus (create_app)
  config.py               Einstellungen aus Umgebungsvariablen, geprüft
  models.py               strenge Pydantic-Modelle = Form der App-Daten (wie src/types.ts)
  repository.py           Stand laden/speichern (eine Transaktion, Versionsprüfung)
  security.py             Token-Prüfung, Drosselung von Fehlversuchen
  middleware.py           Request-ID, Zugriffslog, Sicherheits-Header, Grössenlimit
  errors.py               einheitliche Fehlerantworten
  logging_setup.py        JSON-Logging
  migrate.py, migrations/ Schema-Migrationen
tests/                    pytest; fixtures/state.json wird aus den Test-Beispieldaten der App erzeugt
```
