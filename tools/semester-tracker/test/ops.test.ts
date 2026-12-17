import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sampleSemester } from './fixtures/sample.ts';
import { addRow, changeRowType, cycleCheck, duplicateRow, duplicateSemester, moduleFromTemplate, moveRow, removeRow, renameRow, saveTemplate, setActiveWeeks } from '../src/ops.ts';
import { computeVornote } from '../src/grades.ts';
import { createModule } from '../src/model.ts';
import type { Module } from '../src/types.ts';

const mod = (k: string): Module => sampleSemester().modules.find((m) => m.kuerzel === k)!;

test('removing a row used by the Vornote rule resets the rule to none', () => {
  const m = mod('GED');
  const kurz = m.rows.find((r) => r.label === 'Kurztest')!;
  const res = removeRow(m, kurz.id);
  assert.equal(res.ruleReset, true);
  assert.deepEqual(m.vornote, { kind: 'none' });
  assert.equal(computeVornote(m), null);
  assert.equal(m.rows.length, 4);
});

test('removing an unrelated row keeps the rule', () => {
  const m = mod('DB');
  const res = removeRow(m, m.rows[0].id);
  assert.equal(res.ruleReset, false);
  assert.equal(m.vornote.kind, 'average');
  assert.equal(computeVornote(m), 4.62);
});

test('removing from a weighted rule resets it too', () => {
  const m = createModule();
  const a = addRow(m, { label: 'A', type: 'grade', cells: { 1: 5 } });
  m.vornote = { kind: 'weighted', parts: [{ rowId: a.id, weight: 1 }] };
  assert.equal(removeRow(m, a.id).ruleReset, true);
  assert.equal(m.vornote.kind, 'none');
});

test('removing a missing row does nothing', () => {
  const m = createModule();
  assert.deepEqual(removeRow(m, 'x'), { removed: null, index: -1, ruleReset: false });
});

test('changing type clears entries and resets the rule when needed', () => {
  const m = mod('HM1');
  const bew = m.rows.find((r) => r.type === 'grade')!;
  const res = changeRowType(m, bew.id, 'check');
  assert.equal(res.lost, 3);
  assert.equal(res.ruleReset, true);
  assert.deepEqual(bew.cells, {});
  assert.equal(m.vornote.kind, 'none');
});

test('check cycle: open → done → missed → open', () => {
  assert.equal(cycleCheck(null), 'done');
  assert.equal(cycleCheck(undefined), 'done');
  assert.equal(cycleCheck('done'), 'missed');
  assert.equal(cycleCheck('missed'), null);
});

test('rename, move, duplicate, active weeks', () => {
  const m = mod('ADS');
  const [a, b] = m.rows;
  renameRow(m, a.id, '  Vorlesung neu ');
  assert.equal(a.label, 'Vorlesung neu');
  renameRow(m, a.id, '   ');
  assert.equal(a.label, 'Vorlesung neu');
  moveRow(m, a.id, 1);
  assert.equal(m.rows[1].id, a.id);
  moveRow(m, a.id, 10);
  assert.equal(m.rows.at(-1)!.id, a.id);
  const copy = duplicateRow(m, b.id)!;
  assert.notEqual(copy.id, b.id);
  assert.deepEqual(copy.cells, b.cells);
  setActiveWeeks(m, b.id, [4, 2, 2]);
  assert.deepEqual(b.activeWeeks, [2, 4]);
  setActiveWeeks(m, b.id, []);
  assert.equal(b.activeWeeks, undefined);
});

test('templates keep structure and rule but no data', () => {
  const tpl = saveTemplate(mod('GED'), 'GED-Vorlage');
  const m = moduleFromTemplate(tpl, { kuerzel: 'GED2' });
  assert.equal(m.rows.length, 5);
  assert.ok(m.rows.every((r) => Object.keys(r.cells).length === 0));
  assert.equal(m.vornote.kind, 'bonus');
  assert.equal(m.vornote.rowId, m.rows[3].id);
  assert.deepEqual(m.rows[4].activeWeeks, [2, 4, 6, 8, 10, 12, 14]);
});

test('duplicate semester without data', () => {
  const s = sampleSemester();
  const d = duplicateSemester(s, 'FS27');
  assert.equal(d.name, 'FS27');
  assert.equal(d.modules.length, 6);
  assert.notEqual(d.modules[0].id, s.modules[0].id);
  for (const m of d.modules) for (const r of m.rows) assert.deepEqual(r.cells, {});
  const ads = d.modules.find((m) => m.kuerzel === 'ADS')!;
  assert.deepEqual(ads.vornote, { kind: 'manual', value: null });
});
