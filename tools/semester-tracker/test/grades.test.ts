import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sampleSemester } from './fixtures/sample.ts';
import { computeVornote, finalGrade, parseGrade, roundGrade, round2, semesterAverage, rowGrades } from '../src/grades.ts';
import { createModule, createRow, weekOf, ampel } from '../src/model.ts';
import type { Module } from '../src/types.ts';

const mod = (k: string): Module => sampleSemester().modules.find((m) => m.kuerzel === k)!;

test('GED Vornote = ROUND((avg(Kurztests) + 6) / 2, 2) = 5.96', () => {
  assert.equal(computeVornote(mod('GED')), 5.96);
});

test('DB Vornote = avg(4.0, 4.21, 5.64) = 4.62', () => {
  assert.equal(computeVornote(mod('DB')), 4.62);
});

test('HM1 Vornote = 6.00', () => {
  assert.equal(computeVornote(mod('HM1'))!.toFixed(2), '6.00');
});

test('manual and none rules', () => {
  assert.equal(computeVornote(mod('ADS')), 6);
  assert.equal(computeVornote(mod('STS')), 5.71);
  assert.equal(computeVornote(mod('AE')), null);
});

test('weighted rule', () => {
  const a = createRow({ label: 'A', type: 'grade', cells: { 1: 4, 2: 5 } });
  const b = createRow({ label: 'B', type: 'grade', cells: { 3: 6 } });
  const empty = createRow({ label: 'C', type: 'grade' });
  const m = createModule({ rows: [a, b, empty], vornote: { kind: 'weighted', parts: [{ rowId: a.id, weight: 1 }, { rowId: b.id, weight: 3 }, { rowId: empty.id, weight: 5 }] } });
  assert.equal(computeVornote(m), round2((4.5 + 18) / 4)); // empty part is ignored
});

test('no crash on empty modules, missing rows or dangling rule ids', () => {
  assert.equal(computeVornote(createModule()), null);
  assert.equal(computeVornote(createModule({ vornote: { kind: 'average', rowId: 'nope' } })), null);
  assert.equal(computeVornote({} as Module), null);
  const empty = createRow({ type: 'grade' });
  assert.equal(computeVornote(createModule({ rows: [empty], vornote: { kind: 'bonus', rowId: empty.id, bonus: 6, divisor: 2 } })), null);
  assert.deepEqual(rowGrades(undefined), []);
});

test('grades outside activeWeeks are ignored', () => {
  const r = createRow({ type: 'grade', cells: { 1: 1, 2: 6 }, activeWeeks: [2] });
  assert.equal(computeVornote(createModule({ rows: [r], vornote: { kind: 'average', rowId: r.id } })), 6);
});

test('parseGrade accepts comma and dot, validates 1–6', () => {
  assert.equal(parseGrade('5,5'), 5.5);
  assert.equal(parseGrade(' 4.25 '), 4.25);
  assert.equal(parseGrade('6'), 6);
  assert.equal(parseGrade(''), null);
  assert.ok(Number.isNaN(parseGrade('7')));
  assert.ok(Number.isNaN(parseGrade('0.5')));
  assert.ok(Number.isNaN(parseGrade('abc')));
  assert.ok(Number.isNaN(parseGrade('5,5,5')));
});

test('rounding modes', () => {
  assert.equal(roundGrade(4.74, 'none'), 4.74);
  assert.equal(roundGrade(4.75, '0.5'), 5);
  assert.equal(roundGrade(4.74, '0.5'), 4.5);
  assert.equal(roundGrade(4.25, '0.5'), 4.5);
  assert.equal(roundGrade(4.65, '0.1'), 4.7);
  assert.equal(round2(5.955357), 5.96);
});

test('final grade = w * Vornote + (1 - w) * exam', () => {
  const m = mod('DB');
  m.pruefung = { gewichtVornote: 0.3, note: 5 };
  const f = finalGrade(m);
  assert.ok(Math.abs(f.raw! - (0.3 * 4.62 + 0.7 * 5)) < 1e-9);
  assert.equal(finalGrade(m, { rounding: '0.5' }).value, 5);
  assert.equal(finalGrade(m, { exam: 4 }).raw, 0.3 * 4.62 + 0.7 * 4);
});

test('final grade needs weight; module without rule uses exam alone', () => {
  const m = mod('DB');
  m.pruefung = { gewichtVornote: null, note: 5 };
  assert.equal(finalGrade(m).value, null);
  const ae = mod('AE');
  ae.pruefung.note = 4.5;
  assert.equal(finalGrade(ae).value, 4.5);
});

test('semester average: ECTS-weighted or unweighted with flag', () => {
  assert.deepEqual(semesterAverage([{ grade: 4, ects: 4 }, { grade: 6, ects: 2 }]), { value: 28 / 6, weighted: true, count: 2 });
  assert.deepEqual(semesterAverage([{ grade: 4, ects: 4 }, { grade: 6, ects: null }]), { value: 5, weighted: false, count: 2 });
  assert.equal(semesterAverage([{ grade: null }]).value, null);
});

test('week of semester', () => {
  assert.equal(weekOf('2026-09-14', new Date(2026, 8, 14)), 1);
  assert.equal(weekOf('2026-09-14', new Date(2026, 8, 20)), 1);
  assert.equal(weekOf('2026-09-14', new Date(2026, 8, 21)), 2);
  assert.equal(weekOf('2026-09-14', new Date(2026, 11, 15)), 14);
  assert.equal(weekOf('2026-09-14', new Date(2026, 8, 1)), 0);
  assert.equal(weekOf('2026-09-14', new Date(2027, 1, 1)), 15);
  assert.equal(weekOf('2026-09-14', new Date(2026, 10, 2)), 8); // across DST change
});

test('ampel thresholds', () => {
  assert.equal(ampel(5.2), 'good');
  assert.equal(ampel(4.5), 'ok');
  assert.equal(ampel(3.9), 'bad');
  assert.equal(ampel(null), null);
});
