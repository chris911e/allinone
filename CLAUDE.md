# allinone

A personal grab bag of small, self-contained tools the owner vibecodes for day-to-day
use. Not a product, no users besides the owner. Optimise for "works, is simple,
stays easy to change", not for enterprise polish.

Remote: `github.com/chris911e/allinone`, default branch `main`. Deployed to GitHub Pages
at `https://chris911e.github.io/allinone/<tool>/`.

## Layout

```
tools/<tool>/          one folder per tool, fully self-contained (own README, package.json, tests)
.github/workflows/     pages.yml: test + deploy everything under tools/; ads-trainer-image.yml, ae-trainer-image.yml: Docker images
README.md              repo overview + the tool table
Dockerfile, .dockerignore, .gitignore   leftovers from the repo template (see below)
```

Current tools:

| Tool | Notes |
| ---- | ----- |
| `tools/semester-tracker` | Offline PWA for tracking a ZHAW semester. TypeScript (built to `dist/` by `tsc`). Mandatory self-hosted server in `server/` (Python/uv, FastAPI, PostgreSQL, Docker Compose; CI job `api`, excluded from Pages). Has its own `CLAUDE.md`: read it before touching that folder. |
| `tools/ads-trainer` | Local-only flashcard/exam trainer for the oral ADS exam (HS26), UI in German. TypeScript frontend (`tsc` → `dist/`), Python backend in `server/` (uv, FastAPI, stdlib `sqlite3`) that also serves the frontend; ships as one Docker image; on Pages it only shows a "start it locally" hint. Login is mandatory via the owner's `pps-access-manager` (OAuth + PKCE, `server/src/ads_trainer/auth.py`, settings in `server/.env`); all data is per user id. Questions: `server/src/ads_trainer/questions.toml`. Progress is replayed from the review log (`server/data/ads.db`, gitignored), never in localStorage. |
| `tools/ae-trainer` | Local-only vocabulary trainer for Academic English (SW1-13, German → English), UI in German. Copy of the `ads-trainer` architecture (same login, SQLite, review log, Docker image), on port 3001. Words: `server/src/ae_trainer/vocabulary.toml` (card ids must stay stable), chart drawings: `src/figures.ts`. A week runs in PDF order first and is shuffled on every repetition (`runs`/`repeats` tables). |

## Rules for every tool

- **Static, no build step by default.** A tool's folder *is* the deployed site. Vanilla HTML/CSS/JS
  (ES modules) served as-is. Don't introduce bundlers, frameworks, TypeScript compilation or
  `npm install`-required dependencies unless the owner asks for it. Exception, at the owner's
  request (2026-12): `semester-tracker`, `ads-trainer` and `ae-trainer` are TypeScript, compiled with plain `tsc` to `dist/`
  (gitignored, built in CI). Still no bundler and no runtime dependencies. If a library is
  unavoidable, lazy-load it from a CDN only where it's needed (see how semester-tracker
  loads SheetJS).
- **Self-contained.** A tool must not import from another tool's folder. If something
  ever really needs sharing, create a common folder (e.g. `tools/_shared/`) and mention it
  in the root README, but don't do this speculatively.
- **Relative URLs only.** Pages serves each tool under `/allinone/<tool>/`, so absolute
  paths like `/src/main.js` break in production. Use `./…` or bare relative paths.
- **Tests via `node:test`.** If a tool has `scripts.test` in its `package.json`, CI runs
  `npm test` in that folder and **deploy is blocked if any tool's tests fail** (same for
  `scripts.typecheck`). Keep tests runnable with plain Node and no `npm install`; TypeScript
  tests run directly via Node's built-in type stripping (Node ≥ 22.18).
- **Each tool has a short README** (what it does, how to run it). Its language follows the
  tool's UI language (semester-tracker's README is German).

## Adding a new tool

1. `tools/<name>/index.html` plus whatever it needs. Prefer copying the semester-tracker
   pattern: `package.json` with `start` / `test` scripts, a tiny zero-dep dev server script
   (`scripts/serve.ts` there), `test/*.test.*`. For a plain-JS tool, drop the TypeScript parts.
2. Add `tools/<name>/README.md`.
3. Add a row to the **Tools** table in the root `README.md` (status: working / wip / abandoned)
   and to the table above.
4. Nothing to change in CI: `pages.yml` picks up any `tools/*/package.json`; it runs `npm ci` if
   there's a `package-lock.json`, then the `typecheck` / `test` scripts if present, runs the `build`
   script (if any) before deploying, and publishes the whole `tools/` folder.

## CI / deploy (`.github/workflows/pages.yml`)

- Triggers on push to `main` touching `tools/**` or the workflow itself, plus manual dispatch.
- Job `test`: Node 24, loops over `tools/*/package.json`: `npm ci` (if lockfile), then
  `npm run typecheck` and `npm test` where those scripts exist.
- Job `api`: for every `tools/*/server/pyproject.toml` (uv projects): `uv sync --locked`, ruff, mypy,
  pytest against a PostgreSQL 18 service container (`TEST_PG_ADMIN_URL`). Also blocks deploy.
- Job `deploy`: runs `npm ci && npm run build` for tools with a `build` script (then deletes
  `node_modules`), and uploads `tools/` as the Pages artifact (so sources/tests/scripts get
  published too, which is harmless). `tools/*/server` folders are deleted before the upload, so
  server code never lands on Pages. There is **no index page at the Pages root**; each tool is reached by
  its own path. Add a `tools/index.html` if a landing page is ever wanted.
- `ads-trainer-image.yml` (and its copy `ae-trainer-image.yml`) is separate: on changes to `tools/ads-trainer` it builds `tools/ads-trainer/Dockerfile`,
  pushes `ghcr.io/chris911e/ads-trainer` and notifies the owner's `helm` repo (same pattern as `pps-access-manager`;
  needs the `HELM_DISPATCH_TOKEN` secret, skipped without it).
- One-time repo setting needed: Settings → Pages → Source: GitHub Actions.

## Template leftovers (state as of 2026-12)

This repo was created from a container/Helm app template. The old
`.github/build-and-push.yaml` (Docker build + Helm dispatch) has been deleted in the working
tree. `Dockerfile` and `.gitignore` are **empty** and `.dockerignore` only contains `.env`.
None of them are used. Leave them alone unless the owner asks; if you clean up, removing the
Docker files is safe, and a sensible `.gitignore` would be `node_modules/`, `.DS_Store`, `.env`.

## Working here

- Run commands from inside the tool folder (`cd tools/<tool> && npm test`), not the repo root;
  there is no root `package.json`.
- Commit or push only when asked. Small, focused commits; the history is tiny.
- Before saying a change works, run the tool's tests, and for UI changes actually load the page
  with the tool's dev server (`npm start`), since there's no type checker or linter to catch mistakes.
