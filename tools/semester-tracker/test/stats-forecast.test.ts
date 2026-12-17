import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sampleSemester } from './fixtures/sample.ts';
import { backlog, gradeStats, labelCompletion, moduleCompletion, rowCounts, streak, weeklyTotals } from '../src/stats.ts';
import { linearRegression, projectVornote, requiredExam, semesterForecast } from '../src/forecast.ts';
import { createModule, createRow } from '../src/model.ts';
import type { Module } from '../src/types.ts';

const sem = () => sampleSemester();
const mod = (k: string): Module => sem().modules.find((m) => m.kuerzel === k)!;

test('row and module completion', () => {
  const ads = mod('ADS');
  assert.deepEqual(rowCounts(ads.rows[0]), { done: 12, missed: 2, rate: 12 / 14 });
  const c = moduleCompletion(ads);
  assert.equal(c.done, 12 + 13 + 10);
  assert.equal(c.missed, 2 + 0 + 4);
  assert.equal(moduleCompletion(createModule()).rate, null);
});

test('completion per label only counts modules that have the label', () => {
  const s = sem();
  const byLabel = Object.fromEntries(labelCompletion(s.modules).map((l) => [l.label, l]));
  assert.equal(byLabel.Praktikum.modules, 4); // ADS, DB, HM1, STS
  assert.equal(byLabel.Praktikum.done, 10 + 11 + 12 + 10);
  assert.equal(byLabel.LNW.rate, 1);
  assert.equal(byLabel.Vorlesung.modules, 6);
  assert.equal(byLabel.Kurztest, undefined); // grade rows are not attendance
});

test('weekly totals, streak and backlog', () => {
  const s = sem();
  const t = weeklyTotals(s.modules);
  assert.equal(t.length, 14);
  assert.equal(t[0].missed, 0);
  const st = streak(s.modules, 14, 14);
  assert.equal(st.best, 5); // W1–W5 clean, W6 has AE misses
  assert.equal(st.current, 0);
  const b = backlog(s.modules, 14, 14);
  assert.ok(b.every((x) => x.week >= 13));
  assert.ok(b.some((x) => x.kuerzel === 'GED' && x.label === 'Vorlesung' && x.week === 14));
  assert.deepEqual(backlog([], 14, 0), []);
});

test('grade stats', () => {
  const g = gradeStats(mod('DB'));
  assert.equal(g.count, 3);
  assert.equal(g.best, 5.64);
  assert.ok(Math.abs(g.mean! - 13.85 / 3) < 1e-9);
  assert.ok(g.sd! > 0);
  assert.equal(gradeStats(createModule()).best, null);
});

test('required exam grade', () => {
  // 0.3 * 4.62 + 0.7 * E >= 4  →  E >= 3.7342...
  assert.deepEqual(requiredExam({ vornote: 4.62, weight: 0.3, target: 4 }), { status: 'needed', value: 3.74 });
  assert.equal(requiredExam({ vornote: 4.62, weight: 0.3, target: 6 }).status, 'unreachable');
  assert.equal(requiredExam({ vornote: 6, weight: 0.8, target: 4 }).status, 'safe');
  // with rounding to 0.5, 3.75 is enough for a 4
  assert.equal(requiredExam({ vornote: null, weight: 0, target: 4, rounding: '0.5' }).value, 3.75);
  assert.equal(requiredExam({ vornote: 5, weight: 1, target: 4 }).status, 'safe');
});

test('linear regression', () => {
  const r = linearRegression([{ x: 1, y: 4 }, { x: 2, y: 5 }, { x: 3, y: 6 }])!;
  assert.ok(Math.abs(r.slope - 1) < 1e-9);
  assert.ok(Math.abs(r.predict(4) - 7) < 1e-9);
  assert.equal(linearRegression([{ x: 1, y: 5 }])!.predict(9), 5);
  assert.equal(linearRegression([]), null);
});

test('Vornote projection with open assessments', () => {
  const r = createRow({ type: 'grade', cells: { 2: 4, 4: 5 }, activeWeeks: [2, 4, 6, 8] });
  const m = createModule({ rows: [r], vornote: { kind: 'average', rowId: r.id } });
  const p = projectVornote(m)!;
  assert.equal(p.open.length, 2);
  assert.equal(p.current, 4.5);
  assert.equal(p.expected, 4.5);
  assert.equal(p.trend, 5.25); // trend +0.5/week predicts 6 and 7 → clamped 6
  assert.equal(p.min, 2.75);
  assert.equal(p.max, 5.25);
});

test('projection without open assessments or without grade rule', () => {
  const p = projectVornote(mod('DB'))!;
  assert.equal(p.open.length, 0);
  assert.equal(p.min, 4.62);
  assert.equal(projectVornote(mod('ADS')), null);
  assert.equal(projectVornote(createModule({ vornote: { kind: 'average', rowId: 'x' } }))!.current, null);
});

test('semester forecast range', () => {
  const f = semesterForecast(sem().modules);
  assert.deepEqual(f.excluded, ['AE']);
  assert.equal(f.assumedWeight, true);
  assert.equal(f.weighted, false);
  assert.ok(f.min! <= f.expected! && f.expected! <= f.max!);
  assert.equal(semesterForecast([]).expected, null);
});
