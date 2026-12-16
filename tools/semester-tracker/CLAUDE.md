# semester-tracker

Offline PWA that replaces the owner's old Excel semester tracker (ZHAW, Swiss grade scale
1–6, 4 = pass). Per module: a rows × weeks grid (check rows ✓/✗ and grade rows), a
"Vornote" (pre-exam grade) rule, exam grade, final grade, plus stats and forecasts.
All data lives in `localStorage` under the key `semester-tracker`. No backend, no accounts.

Vanilla ES modules, zero dependencies, no build. SheetJS is lazy-loaded from
`cdn.sheetjs.com` only for Excel import. `README.md` (German) covers usage and the
calculation rules in detail; this file is about how to work on the code.

## Commands (run in this folder)

```sh
npm start        # zero-dep dev server: http://localhost:5173/  (--port N or PORT=N)
npm test         # node --test test/   (38 tests, ~0.1 s, must stay green: CI blocks deploy otherwise)
npm run size     # shipped size; currently ~138 KB raw / ~47 KB gzip for 23 files
node scripts/make-icons.mjs   # regenerate icons/icon-{192,512}.png (only if the icon design changes)
```

`file://` doesn't work (ES modules). No `npm install` needed, ever.

## Architecture

```
index.html          shell; inline script applies saved theme before first paint; loads src/main.js
sw.js               service worker: network-first, cache as offline fallback
src/model.js        constants (SCHEMA_VERSION, GRADE_*, PALETTE, QUICK_LABELS…), factories
                    createRow/createModule/createSemester, weekOf, isRelevant, ampel, fmt/pct
src/grades.js       PURE: parseGrade, roundGrade, computeVornote, finalGrade, semesterAverage
src/stats.js        PURE: completion rates, weekly totals, streak, backlog, gradeStats
src/forecast.js     PURE: requiredExam, linearRegression, projectVornote, semesterForecast
src/ops.js          mutations on a draft (rows/modules/semesters/templates)
src/migrate.js      MIGRATIONS + sanitize(): every load and import passes through migrate()
src/store.js        createStore: state, localStorage persistence, one-step undo, subscribe
src/io.js           JSON export/import, CSV export (semicolon + BOM), old-Excel parser
src/seed.js         initial data (HS26) = the owner's real data from the Excel
src/main.js         bootstrap, hash router, header, theme, full re-render with focus/scroll restore
src/ui/dom.js       h() / s() element helpers, icons, fmtCell, plural
src/ui/overview.js  main view: summary tiles + module cards with grids (largest file, ~470 lines)
src/ui/stats.js, forecast.js, settings.js   the other three routes
src/ui/dialogs.js   popover menu, modal, confirm/prompt, active-weeks dialog, module editor
src/ui/charts.js    tiny hand-written SVG charts (ring, sparkline, weekBars, rangeBar, pctBar)
src/ui/toast.js     toasts with optional "Rückgängig" (undo) button
styles/tokens.css   design tokens (light + dark)
styles/app.css      all components, sectioned by /* ---------- name ---------- */ comments
test/*.test.js      node:test over the pure/logic modules
```

Routes (hash): `#/` Übersicht, `#/stats` Statistik, `#/prognose` Prognose, `#/settings` Einstellungen.

### Data flow

1. `createStore()` loads + `migrate()`s localStorage; falls back to `seedState()`. Unreadable data
   is backed up to `semester-tracker:broken` before being replaced.
2. Every change goes through `store.commit(fn, meta)`: `fn` mutates a `structuredClone` of the
   state (the "draft"), the store saves and emits. Never mutate `store.get()` directly.
3. `main.js` subscribes and **re-renders the whole app** on every commit (`app.replaceChildren`).
   There is no virtual DOM or diffing. Views are plain functions `render*(ctx) → Node`.
4. Focus survives re-renders via `data-fkey` attributes: the focused element's `data-fkey` is
   restored after render, or you pass `{ focus: '<fkey>' }` in commit meta. **Any new interactive
   element that can trigger a commit needs a stable, unique `data-fkey`**, or keyboard users lose
   focus. Scroll position and each grid's horizontal scroll are also preserved.
5. Ephemeral UI state (open popovers, roving tabindex, drag state, "add row" open) lives in a
   module-level `const ui = {…}` inside the view file, not in the store.

`ctx` passed to views: `{ store, state, sem, settings, cw, rerender, update, updateModule }`.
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

## Rules when changing things

**Changing the stored shape** (new field, renamed field, new rule kind…):
1. Bump `SCHEMA_VERSION` in `src/model.js`.
2. Add `MIGRATIONS[oldVersion]` in `src/migrate.js`. Never edit existing steps.
3. Update `sanitize()` / the `clean*` helpers so the new field is validated and defaulted. sanitize
   rebuilds objects field by field, so **a field it doesn't know about is silently dropped on load.**
4. Update the factories in `model.js`, the README "Datenformat" section, and add a test in
   `test/io-migrate.test.js` (old data → new shape).
Real user data is in the owner's browser; a broken migration loses it. `migrate()` throws on data
from a newer schema; keep that.

**Adding/renaming/removing a shipped file** (anything under `src/`, `styles/`, `icons/`, or the
root files): update the `SHELL` list in `sw.js` **and** bump `CACHE` (`semester-tracker-v1` → `-v2`).
Also bump `CACHE` after any change to shell files so offline users get the new version.

**Logic** goes in the pure modules (`grades`, `stats`, `forecast`, `ops`, `migrate`, `io` parsing)
with a `node:test` test. Those files must not touch `document`/`window`/`localStorage`; that's
what keeps them testable in Node. UI files compute nothing beyond formatting.

**Seed data** (`src/seed.js`) mirrors the owner's real Excel and the tests assert on it
(e.g. GED Vornote = 5.96, DB = 4.62). Don't "tidy" the numbers. If seed data must change, update
the tests deliberately. The seed only loads when localStorage is empty, so editing it does not
affect the owner's existing data.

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
  every file saying what it is. Files stay small and single-purpose.
- Number display: `fmt(v)` (2 decimals, `–` for null), `pct(rate)`, `fmtCell(v)` for grid cells.

## Verifying a change

1. `npm test`.
2. For anything visible: `npm start`, open http://localhost:5173/ and click through the affected
   view, in light **and** dark theme and at a narrow width (< 860 px breakpoint). Check keyboard
   focus after the action. A hard reload may be needed because of the service worker (DevTools →
   Application → "Update on reload" helps).
3. `npm run size` if you added code or assets; there's no hard budget, but it's lean on purpose.

## Known gaps / ideas (not done yet)

- README mentions "wie in der Spezifikation", but the original spec isn't in the repo; the
  README plus the code are the source of truth.
- Undo is one step only.
- No sync between devices; JSON export/import (Einstellungen) is the backup path.
- UI files (`ui/*`) have no automated tests; only the logic modules are covered.
