// Pure forecasting. Every result here is an estimate and must be labelled as such in the UI.
import { ASSUMED_WEIGHT, GRADE_MAX, GRADE_MIN, isRelevant, weekList } from './model.ts';
import { clampGrade, computeVornote, finalGrade, halfStep, isGrade, mean, rowGrades, ruleRowIds, semesterAverage } from './grades.ts';
import type { Module, Rounding, Row } from './types.ts';

export type RequiredExam = { status: 'needed' | 'safe' | 'unreachable'; value: number | null };
export interface Regression { slope: number; intercept: number; predict: (x: number) => number }
export interface OpenAssessment { rowId: string; week: number }
export interface Projection { current: number | null; open: OpenAssessment[]; expected: number | null; trend: number | null; min: number | null; max: number | null }
export interface ForecastItem { kuerzel: string; ects: number | null; expected: number; min: number; max: number }
export interface SemesterForecast { items: ForecastItem[]; excluded: string[]; assumedWeight: boolean; weighted: boolean; expected: number | null; min: number | null; max: number | null }

export const TARGETS = [4, 4.5, 5, 5.5, 6];

/**
 * Exam grade needed to reach `target`, considering final rounding.
 * vornote null = no Vornote rule (exam counts alone).
 * status: 'needed' | 'safe' (any grade ≥ 1 suffices) | 'unreachable' (> 6 needed)
 */
export function requiredExam({ vornote, weight, target, rounding = 'none' }: { vornote: number | null; weight: number; target: number; rounding?: Rounding }): RequiredExam {
  const threshold = target - halfStep(rounding);
  let needed: number;
  if (vornote == null) needed = threshold;
  else if (weight >= 1) return { status: vornote >= threshold ? 'safe' : 'unreachable', value: null };
  else needed = (threshold - weight * vornote) / (1 - weight);
  const value = Math.ceil(needed * 100 - 1e-6) / 100;
  if (value > GRADE_MAX) return { status: 'unreachable', value };
  if (value <= GRADE_MIN) return { status: 'safe', value };
  return { status: 'needed', value };
}

/** Least squares fit over [{x, y}]. One point gives a flat line. */
export function linearRegression(points: { x: number; y: number }[]): Regression | null {
  const n = points.length;
  if (!n) return null;
  const mx = mean(points.map((p) => p.x))!;
  const my = mean(points.map((p) => p.y))!;
  let sxy = 0;
  let sxx = 0;
  for (const p of points) {
    sxy += (p.x - mx) * (p.y - my);
    sxx += (p.x - mx) ** 2;
  }
  const slope = sxx ? sxy / sxx : 0;
  return { slope, intercept: my - slope * mx, predict: (x) => my + slope * (x - mx) };
}

/** Open assessments: empty cells of rule rows in weeks declared via activeWeeks. */
export function openAssessments(module: Module, weeks = 14): OpenAssessment[] {
  const out: OpenAssessment[] = [];
  for (const id of ruleRowIds(module?.vornote)) {
    const row = (module.rows || []).find((r) => r.id === id && r.type === 'grade');
    if (!row || !row.activeWeeks?.length) continue;
    for (const w of weekList(weeks)) {
      if (isRelevant(row, w) && !isGrade(row.cells?.[w])) out.push({ rowId: id, week: w });
    }
  }
  return out;
}

function withFilled(module: Module, open: OpenAssessment[], valueFor: (row: Row, week: number) => number): Module {
  const rows = module.rows.map((r) => {
    const mine = open.filter((o) => o.rowId === r.id);
    if (!mine.length) return r;
    const cells = { ...r.cells };
    for (const o of mine) cells[o.week] = valueFor(r, o.week);
    return { ...r, cells };
  });
  return { ...module, rows };
}

/**
 * Projection of the Vornote while assessments are still open.
 * Returns { current, open, expected (current average), trend (linear), min, max } or null
 * when the rule does not depend on grade rows.
 */
export function projectVornote(module: Module, weeks = 14): Projection | null {
  const kind = module?.vornote?.kind;
  if (kind !== 'average' && kind !== 'bonus' && kind !== 'weighted') return null;
  const current = computeVornote(module, weeks);
  const open = openAssessments(module, weeks);
  if (!open.length) return { current, open, expected: current, trend: current, min: current, max: current };
  const fits = new Map<string, { avg: number | null; reg: Regression | null }>();
  for (const r of module.rows) {
    const pts = rowGrades(r, weeks).map((g) => ({ x: g.week, y: g.value }));
    fits.set(r.id, { avg: mean(pts.map((p) => p.y)), reg: linearRegression(pts) });
  }
  const hasData = open.every((o) => fits.get(o.rowId)!.avg != null);
  const calc = (fn: (row: Row, week: number) => number) => computeVornote(withFilled(module, open, fn), weeks);
  return {
    current,
    open,
    expected: hasData ? calc((r) => fits.get(r.id)!.avg!) : null,
    trend: hasData ? calc((r, w) => clampGrade(fits.get(r.id)!.reg!.predict(w))) : null,
    min: calc(() => GRADE_MIN),
    max: calc(() => GRADE_MAX),
  };
}

/**
 * Expected semester average as a range. Per module:
 *  - exam known: final grade
 *  - otherwise: exam assumed ≈ expected Vornote, range from the Vornote band and exam ±0.5
 * Modules without Vornote and without exam are excluded.
 */
export function semesterForecast(modules: Module[], { weeks = 14, rounding = 'none', examSpread = 0.5 }: { weeks?: number; rounding?: Rounding; examSpread?: number } = {}): SemesterForecast {
  const items: ForecastItem[] = [];
  const excluded: string[] = [];
  let assumedWeight = false;
  for (const m of modules) {
    const fin = finalGrade(m, { weeks, rounding });
    if (fin.value != null) {
      items.push({ kuerzel: m.kuerzel, ects: m.ects, expected: fin.value, min: fin.value, max: fin.value });
      continue;
    }
    const proj = projectVornote(m, weeks);
    const vExp = proj ? (proj.expected ?? proj.current) : fin.vornote;
    if (vExp == null) { excluded.push(m.kuerzel); continue; }
    const vMin = proj?.min ?? vExp;
    const vMax = proj?.max ?? vExp;
    let w = fin.weight;
    if (w == null) { w = ASSUMED_WEIGHT; assumedWeight = true; }
    const eLo = clampGrade(vExp - examSpread);
    const eHi = clampGrade(vExp + examSpread);
    items.push({ kuerzel: m.kuerzel, ects: m.ects, expected: vExp, min: w * vMin + (1 - w) * eLo, max: w * vMax + (1 - w) * eHi });
  }
  const avg = (key: 'expected' | 'min' | 'max') => semesterAverage(items.map((i) => ({ grade: i[key], ects: i.ects })));
  const e = avg('expected');
  return { items, excluded, assumedWeight, weighted: e.weighted, expected: e.value, min: avg('min').value, max: avg('max').value };
}
