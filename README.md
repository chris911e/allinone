# allinone

A grab bag of small tools I vibecode for my own day-to-day use. Nothing here
is meant to be a polished product: each tool exists because it scratched an
itch, and it stays as long as it's useful.

## Tools

| Tool | What it does | Status |
| ---- | ------------ | ------ |
| [`semester-tracker`](tools/semester-tracker) | Cozy semester tracker: weekly grid per module, Vornote/final grades, stats and forecasts. PWA backed by a mandatory self-hosted FastAPI + PostgreSQL server (`server/`, Docker Compose), works offline once connected | working |
| [`ads-trainer`](tools/ads-trainer) | Cozy flashcard trainer for the oral ADS exam (HS26): run through all questions with saved progress, exam simulation, spaced repetition, filters by topic / difficulty / what you know. Runs locally (`npm start`): TypeScript frontend, FastAPI + SQLite backend, login via `pps-access-manager` | working |
| [`ae-trainer`](tools/ae-trainer) | Quizlet-style vocabulary trainer for Academic English (German → English), by semester week: flashcards, gap sentences, configurable quiz, redrawn chart types, saved progress. Runs locally (`npm start`): TypeScript frontend, FastAPI + SQLite backend, login via `pps-access-manager` | working |


<!-- Add a row per tool, e.g.:
| [`tool-name`](tools/tool-name) | One-line description | working / wip / abandoned |
-->

## Layout

Each tool lives in its own folder with its own short README covering what it
does and how to run it. Shared bits (if any ever show up) go in a common
folder instead of being copy-pasted around.

## Building and deploying

Tools are static pages. Most have no build step; a tool with a `build` script
(e.g. `semester-tracker`, which is written in TypeScript) is built in CI. On every push
to `main` that touches `tools/`, [`.github/workflows/pages.yml`](.github/workflows/pages.yml)
runs each tool's `npm run typecheck` and `npm test` (where they exist), builds the tools
that have a `build` script, and publishes the `tools/` folder to GitHub Pages,
so a tool ends up at `https://<user>.github.io/<repo>/<tool>/`. One-time setup:
**Settings → Pages → Source: GitHub Actions**.

## License

[MIT](LICENSE)
