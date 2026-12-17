import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sampleState } from './fixtures/sample.ts';
import { currentSemester, freshState, mondayOfIsoWeek } from '../src/seed.ts';
import { migrate } from '../src/migrate.ts';
import { detectWeeks, exportJSON, importJSON, parseTrackerRows, toCSV } from '../src/io.ts';
import { createStore, STORAGE_KEY } from '../src/store.ts';
import { computeVornote } from '../src/grades.ts';
import { SCHEMA_VERSION } from '../src/model.ts';

const memory = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v), map: m };
};

test('JSON round trip keeps everything', () => {
  const s = sampleState();
  const back = importJSON(exportJSON(s));
  assert.deepEqual(back, s);
});

test('migrate unversioned bare semester and sanitise garbage', () => {
  const out = migrate({
    name: 'Alt',
    modules: [{ kuerzel: 'X', rows: [{ id: 'r', label: 'Test', type: 'grade', cells: { 1: '5,5', 2: 9, 3: 'x', 99: 4 } }], vornote: { kind: 'average', rowId: 'r' }, ects: -3 },
      { rows: 'nope', vornote: { kind: 'average', rowId: 'gone' } }],
  });
  assert.equal(out.schemaVersion, SCHEMA_VERSION);
  const [x, y] = out.semesters[0].modules;
  assert.deepEqual(x.rows[0].cells, { 1: 5.5 });
  assert.equal(x.ects, null);
  assert.equal(computeVornote(x), 5.5);
  assert.deepEqual(y.rows, []);
  assert.deepEqual(y.vornote, { kind: 'none' });
});

test('migrate rejects newer schema and non-objects', () => {
  assert.throws(() => migrate({ schemaVersion: SCHEMA_VERSION + 1 }));
  assert.throws(() => migrate(null));
  assert.throws(() => importJSON('{oops'));
});

test('store seeds, persists, undoes and survives broken storage', () => {
  const storage = memory();
  const store = createStore({ storage, seed: sampleState });
  assert.equal(store.get().semesters[0].modules.length, 6);
  store.commit((s) => { s.semesters[0].modules.pop(); }, { undoable: true });
  assert.equal(JSON.parse(storage.getItem(STORAGE_KEY)!).semesters[0].modules.length, 5);
  store.undo();
  assert.equal(store.get().semesters[0].modules.length, 6);

  const broken = memory({ [STORAGE_KEY]: '{not json' });
  const s2 = createStore({ storage: broken, seed: sampleState });
  assert.equal(s2.get().semesters.length, 1);
  assert.equal(broken.getItem(`${STORAGE_KEY}:broken`), '{not json');
});

test('CSV export has one block per module', () => {
  const csv = toCSV(sampleState().semesters[0]);
  assert.ok(csv.startsWith('﻿GED;W1;'));
  assert.ok(csv.includes('Kurztest;;6;;6;;5,375'));
  assert.ok(csv.includes('Bewertet;;;;4;;;4,21'));
});

test('Excel layout parser detects modules, grade and check rows', () => {
  const T = true;
  const F = false;
  const aoa = [
    [null, 'Modul', 'W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8', 'W9', 'W10', 'W11', 'W12', 'W13', 'W14', 'Vornote'],
    [null, 'GED', null, null, null, null, null, null, null, null, null, null, null, null, null, null, 5.955],
    [null, 'Vorlesung', T, T, T, T, T, T, T, T, T, T, T, T, null, F],
    [null, 'Kurztest', null, 6, null, 6, null, 5.375],
    [],
    [null, 'ADS', null, null, null, null, null, null, null, null, null, null, null, null, null, null, 6],
    [null, 'Abgabe', 'TRUE', 'FALSE', 'WAHR'],
  ];
  const mods = parseTrackerRows(aoa);
  assert.deepEqual(mods.map((m) => m.kuerzel), ['GED', 'ADS']);
  const [ged, ads] = mods;
  assert.deepEqual(ged.rows.map((r) => r.type), ['check', 'grade']);
  assert.equal(ged.rows[0].cells[14], 'missed');
  assert.equal(ged.rows[1].cells[6], 5.375);
  assert.deepEqual(ged.vornote, { kind: 'manual', value: 5.96 });
  assert.deepEqual(ads.rows[0].cells, { 1: 'done', 2: 'missed', 3: 'done' });
  assert.deepEqual(parseTrackerRows([]), []);
  assert.equal(detectWeeks(aoa), 14);
  assert.equal(detectWeeks([]), 14);
  assert.equal(detectWeeks([[null, 'Modul', 'W1', 'W2', 'W3', 'Vornote']]), 3);
});

test('a fresh start is one empty semester that passes migrate() unchanged', () => {
  const s = freshState(new Date(2026, 11, 17));
  assert.equal(s.semesters.length, 1);
  assert.equal(s.semesters[0].modules.length, 0);
  assert.equal(s.templates.length, 0);
  assert.equal(s.activeSemesterId, s.semesters[0].id);
  assert.deepEqual(migrate(structuredClone(s)), s);
  const store = createStore({ storage: memory(), seed: freshState });
  assert.equal(store.get().semesters[0].modules.length, 0);
});

test('fresh semester is named and dated after the current ZHAW semester', () => {
  assert.equal(mondayOfIsoWeek(2026, 38), '2026-09-14'); // HS26 in the old Excel
  assert.equal(mondayOfIsoWeek(2027, 8), '2027-02-22');
  assert.equal(mondayOfIsoWeek(2021, 1), '2021-01-04');
  assert.equal(mondayOfIsoWeek(2026, 1), '2025-12-29'); // ISO week 1 can start in December
  assert.deepEqual(currentSemester(new Date(2026, 11, 17)), { name: 'HS26', startDate: '2026-09-14' });
  assert.deepEqual(currentSemester(new Date(2027, 0, 10)), { name: 'HS26', startDate: '2026-09-14' }); // January: HS still running
  assert.deepEqual(currentSemester(new Date(2027, 2, 1)), { name: 'FS27', startDate: '2027-02-22' });
  assert.deepEqual(currentSemester(new Date(2027, 6, 31)), { name: 'FS27', startDate: '2027-02-22' });
  assert.deepEqual(currentSemester(new Date(2027, 7, 1)), { name: 'HS27', startDate: '2027-09-20' });
});
