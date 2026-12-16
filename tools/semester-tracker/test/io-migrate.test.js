import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seedState } from '../src/seed.js';
import { migrate } from '../src/migrate.js';
import { detectWeeks, exportJSON, importJSON, parseTrackerRows, toCSV } from '../src/io.js';
import { createStore, STORAGE_KEY } from '../src/store.js';
import { computeVornote } from '../src/grades.js';
import { SCHEMA_VERSION } from '../src/model.js';

const memory = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), map: m };
};

test('JSON round trip keeps everything', () => {
  const s = seedState();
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
  const store = createStore({ storage, seed: seedState });
  assert.equal(store.get().semesters[0].modules.length, 6);
  store.commit((s) => { s.semesters[0].modules.pop(); }, { undoable: true });
  assert.equal(JSON.parse(storage.getItem(STORAGE_KEY)).semesters[0].modules.length, 5);
  store.undo();
  assert.equal(store.get().semesters[0].modules.length, 6);

  const broken = memory({ [STORAGE_KEY]: '{not json' });
  const s2 = createStore({ storage: broken, seed: seedState });
  assert.equal(s2.get().semesters.length, 1);
  assert.equal(broken.getItem(`${STORAGE_KEY}:broken`), '{not json');
});

test('CSV export has one block per module', () => {
  const csv = toCSV(seedState().semesters[0]);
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
