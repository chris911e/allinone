# semester-tracker

Offline PWA that replaces the owner's old Excel semester tracker (ZHAW, Swiss grade scale
1–6, 4 = pass). Per module: a rows × weeks grid (check rows ✓/✗ and grade rows), a
"Vornote" (pre-exam grade) rule, exam grade, final grade, plus stats and forecasts.
Data lives on a self-hosted server (`server/`: FastAPI + PostgreSQL in Docker, Python via `uv`, own
README and tests), which is **mandatory** (owner's decision, 2026-12): without a configured server
`main.ts` renders only the connect screen (`ui/connect.ts`). `localStorage` (key `semester-tracker`)
is the offline cache, so a connected device keeps working offline. No accounts: one bearer token per server.

TypeScript (strict), compiled by plain `tsc` to browser ES modules in `dist/`. No bundler, no
framework, no runtime dependencies; `typescript` and `@types/node` are the only devDependencies.
SheetJS is lazy-loaded from `cdn.sheetjs.com` only for Excel import. `README.md` (German) covers
usage and the calculation rules in detail; this file is about how to work on the code.

## Commands (run in this folder)

```sh
npm install      # once: typescript + @types/node (needed for start/build/typecheck, not for test)
npm start        # tsc --watch + dev server: http://localhost:5173/  (--port N or PORT=N)
npm run build    # tsc: src/**/*.ts → dist/**/*.js
npm run typecheck  # tsc for src (browser) and for test/ + scripts/ (Node)
npm test         # node --test "test/*.test.ts"  (54 tests, ~0.7 s; runs the .ts sources directly)
npm run size     # shipped size of a build; currently ~161 KB raw / ~52 KB gzip for 25 files
node scripts/make-icons.ts   # regenerate icons/icon-{192,512}.png (only if the icon design changes)
```

CI runs `typecheck` and `test` (both must stay green, otherwise deploy is blocked), then `build`.
`file://` doesn't work (ES modules). Node ≥ 22.18 (built-in type stripping runs tests and scripts).

### How the TypeScript is set up

- **Erasable syntax only** (`erasableSyntaxOnly`): type annotations, `as`, `!`, `import type`,
  interfaces, overload signatures. No `enum`, `namespace`, parameter properties or decorators.
  So `dist/` is exactly `src/` minus the types, and Node can run the same files directly.
- **Imports use `.ts` extensions** (`import { x } from './model.ts'`). Node needs that; `tsc` rewrites
  them to `.js` in `dist/` (`rewriteRelativeImportExtensions`). Type-only imports must be
  `import type` (`verbatimModuleSyntax`), or Node would try to load them at runtime.
- **Dynamic imports need a literal specifier.** With a variable, tsc wraps the import in a runtime
  path-rewriting helper. The SheetJS URL is written inline in `io.ts`; its types are in
  `src/sheetjs.d.ts`, whose module name must match the URL exactly (bump both together).
- Two configs: `tsconfig.json` = `src/` for the browser (DOM lib, no Node types, emits `dist/`);
  `tsconfig.node.json` = `test/` + `scripts/` with Node types, check only.
- `src/types.ts` holds the domain types (`State`, `Semester`, `Module`, `Row`, `VornoteRule`, `Ctx`…).
  It compiles to an empty `dist/types.js` that nothing loads.
- `VornoteRule` is a union where each variant lists the others' fields as `?: undefined`, so
  `m.vornote.rowId` / `.parts` can be read without narrowing (as the UI does). Narrow on `kind`
  when you need the field to be present.
- `migrate.ts` takes untrusted data and uses `any` for it on purpose; everything after `sanitize()`
  is fully typed.
- `dist/` and `node_modules/` are gitignored. Pages gets `dist/` from the CI build.

## Architecture

```
index.html          shell; inline script applies saved theme before first paint; loads dist/main.js
sw.js               service worker (plain JS, must sit at the root for its scope): network-first, cache as offline fallback
src/types.ts        domain + app types (types only)
src/sheetjs.d.ts    minimal types for the lazy-loaded SheetJS module
src/model.ts        constants (SCHEMA_VERSION, GRADE_*, PALETTE, QUICK_LABELS…), factories
                    createRow/createModule/createSemester, weekOf, isRelevant, ampel, fmt/pct
src/grades.ts       PURE: parseGrade, roundGrade, computeVornote, finalGrade, semesterAverage
src/stats.ts        PURE: completion rates, weekly totals, streak, backlog, gradeStats
src/forecast.ts     PURE: requiredExam, linearRegression, projectVornote, semesterForecast
src/ops.ts          mutations on a draft (rows/modules/semesters/templates)
src/migrate.ts      MIGRATIONS + sanitize(): every load and import passes through migrate()
src/store.ts        createStore: state, localStorage persistence, one-step undo, subscribe
src/sync.ts         createSync: server sync engine (debounced push, pull, version conflicts, offline retry). No DOM
                    rendering; main.ts wires it up (status dot, conflict dialog), settings.ts has the card, ui/connect.ts the form
src/io.ts           JSON export/import, CSV export (semicolon + BOM), old-Excel parser
src/seed.ts         freshState(): the empty start (one semester named/dated after the current ZHAW semester)
src/main.ts         bootstrap, hash router, header, theme, full re-render with focus/scroll restore
src/ui/dom.ts       h() / s() element helpers (typed per tag: h('input') is an HTMLInputElement), icons, fmtCell, plural
src/ui/overview.ts  main view: summary tiles + module cards with grids (largest file, ~470 lines)
src/ui/stats.ts, forecast.ts, settings.ts   the other three routes
src/ui/connect.ts   connect screen, shown instead of the app while `sync.url` is null
src/ui/dialogs.ts   popover menu, modal, confirm/prompt, active-weeks dialog, module editor
src/ui/charts.ts    tiny hand-written SVG charts (ring, sparkline, weekBars, rangeBar, pctBar)
src/ui/toast.ts     toasts with optional "Rückgängig" (undo) button
styles/tokens.css   design tokens (light + dark)
styles/app.css      all components, sectioned by /* ---------- name ---------- */ comments
test/*.test.ts      node:test over the pure/logic modules (run directly by Node)
test/fixtures/sample.ts   sample data for tests (the owner's old Excel, HS26); not shipped
scripts/*.ts        dev server (+ tsc --watch), size measurement, icon generator
dist/               build output (gitignored)
server/             sync API + Postgres (Python/uv, Docker Compose). See server/README.md (German)
```

Routes (hash): `#/` Übersicht, `#/stats` Statistik, `#/prognose` Prognose, `#/settings` Einstellungen.

### Data flow

1. `createStore()` loads + `migrate()`s localStorage; falls back to `freshState()` (empty semester). Unreadable data
   is backed up to `semester-tracker:broken` before being replaced.
2. Every change goes through `store.commit(fn, meta)`: `fn` mutates a `structuredClone` of the
   state (the "draft"), the store saves and emits. Never mutate `store.get()` directly.
3. `main.ts` subscribes: `sync.onCommit(meta)` marks the state dirty and schedules a push (unless
   `meta.source === 'server'`, i.e. the change came from a pull), then it **re-renders the whole app** on every commit (`app.replaceChildren`).
   There is no virtual DOM or diffing. Views are plain functions `render*(ctx) → Node`.
4. Focus survives re-renders via `data-fkey` attributes: the focused element's `data-fkey` is
   restored after render, or you pass `{ focus: '<fkey>' }` in commit meta. **Any new interactive
   element that can trigger a commit needs a stable, unique `data-fkey`**, or keyboard users lose
   focus. Scroll position and each grid's horizontal scroll are also preserved.
5. Ephemeral UI state (open popovers, roving tabindex, drag state, "add row" open) lives in a
   module-level `const ui = {…}` inside the view file, not in the store.

`ctx` passed to views (type `Ctx` in `types.ts`): `{ store, sync, state, sem, settings, cw, rerender, update, updateModule }`.
- `ctx.update((sem, state) => …, meta)`: commit against the active semester.
- `ctx.updateModule(mid, (module, state) => …, meta)`: commit against one module.
- `cw` = current semester week from `weekOf()` (0 = before start, `weeks + 1` = after end).

### Undo pattern

Undo is a single snapshot. Destructive actions do:

```js
ctx.updateModule(m.id, (mm) => removeRow(mm, row.id), { undoable: true });
toast('Zeile entfernt', { undo: () => ctx.store.undo() });
```

Any later non-undoable commit drops the snapshot *and* strips the undo button from the visible
toast (`invalidateUndo()` in `main.js`). Follow this pattern for every delete/archive/reset.

## Domain model (schemaVersion 1)

```
State    { schemaVersion, activeSemesterId, settings, semesters[], templates[] }
Settings { rounding: 'none'|'0.1'|'0.5', theme: 'system'|'light'|'dark', thresholds: { good: 5, ok: 4 } }
Semester { id, name, startDate 'YYYY-MM-DD', weeks (1–30, default 14), archived, modules[] }
Module   { id, kuerzel, name, ects|null, color '#rrggbb', rows[], vornote: Rule,
           pruefung: { gewichtVornote: 0..1|null, note: grade|null }, archived, collapsed }
Row      { id, label, type: 'check'|'grade', cells: { [week]: 'done'|'missed'|number }, activeWeeks?: number[] }
Rule     { kind: 'none' } | { kind: 'manual', value } | { kind: 'average', rowId }
         | { kind: 'bonus', rowId, bonus, divisor } | { kind: 'weighted', parts: [{ rowId, weight }] }
Template { id, name, rows: [{label,type,activeWeeks?}], vornote (rowIndex instead of rowId), gewichtVornote }
```

German domain terms are kept in identifiers on purpose: *Kürzel* (module code), *Vornote*
(pre-exam/coursework grade), *Prüfung* (exam), *gewichtVornote* (weight of Vornote in the final
grade), *Endnote* (final grade), *Ampel* (traffic-light rating), *Rückstand* (backlog).

Key semantics (details and formulas in README "Rechenregeln"):
- Empty cell = no entry (key absent; `setCell(…, null)` deletes it). Check cells cycle
  empty → done → missed → empty (`cycleCheck`).
- `activeWeeks` absent/empty = every week counts. Weeks outside it are rendered hatched and
  ignored by every stat. Always go through `isRelevant(row, week)`.
- Rates are `done / (done + missed)`; empty cells never count as missed.
- Rules reference rows by id. Removing a row or turning a grade row into a check row resets
  the rule to `none` (`ops.removeRow` / `changeRowType` return `ruleReset` so the UI can say so).
  Templates store `rowIndex` instead and remap on instantiation (`moduleFromTemplate`).
- Vornote is rounded to 2 decimals; final grade uses the rounding setting; `requiredExam`
  accounts for that rounding (with 0.5 rounding, 3.75 is enough for a 4).
- Semester average is ECTS-weighted only if *every* counted module has ECTS; otherwise unweighted
  and the UI must say "ungewichtet".
- Forecasts are estimates and must be labelled as such. If a module has no weight, forecasts
  assume `ASSUMED_WEIGHT` (0.3) and the UI must show that it's an assumption.
- Functions that take `weeks` default to 14. **Always pass `sem.weeks`**; forgetting it is an easy,
  silent bug for semesters with a different length.

### Server sync (`src/sync.ts`, `server/`)

- Server = source of truth, localStorage = offline cache. `GET/PUT /api/state` move the whole
  state; every PUT carries the `version` it is based on, a stale one gets 409 and changes nothing.
- Local keys: `semester-tracker:server` (`{url, token}`), `semester-tracker:sync` (`{version, dirty}`),
  `semester-tracker:backup` (local data saved before "Serverdaten übernehmen").
- A device that never synced and finds data on the server always asks (never silently overwrites
  either side). "Später entscheiden" pauses sync until "Jetzt synchronisieren" / the header dot.
- URL: `https://` only, `http://` just for localhost (`validateServerUrl`). The token is never put
  in the DOM or URLs; `sync.url` exposes the URL only.
- `sw.js` ignores `/api/` requests (never cached).
- **The server validates the exact client shape** (`server/src/tracker_api/models.py`, plus the
  normalized tables in `repository.py`). Changing the stored shape therefore also means: update
  `models.py` + `repository.py`, add a SQL migration, regenerate `server/tests/fixtures/state.json`
  (`node scripts/make-server-fixture.ts`),
  run the server tests (see server/README.md). Otherwise saves start failing with 422.

## Rules when changing things

**Changing the stored shape** (new field, renamed field, new rule kind…):
1. Bump `SCHEMA_VERSION` in `src/model.ts`.
2. Add `MIGRATIONS[oldVersion]` in `src/migrate.ts`. Never edit existing steps.
3. Update `sanitize()` / the `clean*` helpers so the new field is validated and defaulted. sanitize
   rebuilds objects field by field, so **a field it doesn't know about is silently dropped on load.**
4. Update the types in `src/types.ts`, the factories in `model.ts`, the README "Datenformat"
   section, and add a test in `test/io-migrate.test.ts` (old data → new shape).
Real user data is in the owner's browser; a broken migration loses it. `migrate()` throws on data
from a newer schema; keep that.

**Adding/renaming/removing a shipped file** (a `src/*.ts` file, which ships as `dist/*.js`, or
anything under `styles/`, `icons/`, or the root files): update the `SHELL` list in `sw.js` (with the
`./dist/….js` path) **and** bump `CACHE` (currently `semester-tracker-v5`). Also bump `CACHE` after
any change to shell files so offline users get the new version.

**Logic** goes in the pure modules (`grades`, `stats`, `forecast`, `ops`, `migrate`, `io` parsing)
with a `node:test` test. Those files must not touch `document`/`window`/`localStorage`; that's
what keeps them testable in Node. (`io.ts` has one DOM function, `download()`, which tests don't call.) UI files compute nothing beyond formatting.

**The app ships no data.** A fresh start (empty localStorage, or "Alles löschen und neu anfangen")
is `freshState()` from `src/seed.ts`: one empty semester. The sample data in
`test/fixtures/sample.ts` mirrors the owner's old Excel and the tests assert on it (e.g. GED
Vornote = 5.96, DB = 4.62). Don't "tidy" those numbers; if they must change, update the tests
deliberately. It is also the base of the server fixture (`scripts/make-server-fixture.ts`).

## Conventions

- **UI language: German (de-CH).** Swiss spelling: no "ß" ("schliessen", "Grösse"), quotes
  „like this", numbers via `toLocaleDateString('de-CH')`. Grade input accepts both `,` and `.`.
  Code, identifiers (apart from the domain terms above) and comments: English.
- **No `innerHTML` with data.** Build DOM with `h(tag, props, ...children)` / `s()` for SVG from
  `ui/dom.js`; children are inserted as text nodes. Props: `class`, `style` (object),
  `onClick`-style listeners, `value/checked/selected` set as properties, `null/false` skipped.
- **Accessibility is a feature here, keep it working:** the grid is an ARIA grid with roving
  tabindex and full keyboard support (arrows, Home/End, Space/Enter, digits type a grade,
  Delete clears); every cell has an `aria-label`; icon buttons have `aria-label`; toasts use a
  polite live region; there's a skip link; `prefers-reduced-motion` is respected. Module
  reordering has a keyboard path (arrow keys on the grip) as well as drag.
- **Styling:** only use tokens from `tokens.css` (`var(--sage)`, `--terra`, `--surface-2`,
  `--radius`, `--t`…), no hard-coded colours in `app.css`. Dark values exist **twice** in
  `tokens.css` (the `prefers-color-scheme` media block and `:root[data-theme="dark"]`); change
  both. Look: calm, warm, earthy, "cozy". Keep it that way.
- Charts are small hand-written SVG functions in `ui/charts.js`; don't add a chart library.
- Code style (no linter configured, match existing): 2-space indent, single quotes, semicolons,
  trailing commas, arrow functions, long one-liners are fine, a one-line comment at the top of
  every file saying what it is. Files stay small and single-purpose. Types: annotate exported
  functions' parameters and return types; prefer `!` / `as` over adding runtime checks just to
  satisfy the compiler when the value is known to exist (e.g. `td.dataset.mid!`).
- Number display: `fmt(v)` (2 decimals, `–` for null), `pct(rate)`, `fmtCell(v)` for grid cells.

## Verifying a change

1. `npm run typecheck && npm test`.
2. For anything visible: `npm start`, open http://localhost:5173/ and click through the affected
   view, in light **and** dark theme and at a narrow width (< 860 px breakpoint). Check keyboard
   focus after the action. A hard reload may be needed because of the service worker (DevTools →
   Application → "Update on reload" helps).
3. `npm run size` if you added code or assets; there's no hard budget, but it's lean on purpose.

## Known gaps / ideas (not done yet)

- There is no original spec in the repo; the README, `src/types.ts` and the code are the source
  of truth.
- `store.commit` strips `undoable` from the meta it passes to listeners, so the
  `if (!meta?.undoable) invalidateUndo()` check in `main.ts` is always true. Harmless today (the
  new toast is created after the commit), but the condition doesn't do what it reads like.
- Undo is one step only.
- Sync is whole-state (last writer must resolve a conflict), not per-field merging. Fine for one
  person on a few devices; two devices editing offline at once always end in the conflict dialog.
- Sync status updates the header dot and the settings text **in place** (`[data-sync-status]`
  elements, `showSyncStatus` in main.ts) instead of re-rendering, so typing isn't interrupted.
- UI files (`ui/*`) have no automated tests; only the logic modules are covered.
