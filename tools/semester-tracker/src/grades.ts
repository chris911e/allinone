// Pure grade calculations (Swiss scale 1.0 – 6.0, 4.0 = pass).
import { GRADE_MIN, GRADE_MAX, isRelevant, weekList } from './model.ts';
import type { Module, Rounding, Row, VornoteRule } from './types.ts';

const EPS = 1e-9;

/** Parse user input. Returns a number, null for empty input, NaN for invalid. Accepts "5,5" and "5.5". */
export function parseGrade(input: unknown): number | null {
  if (input == null) return null;
  if (typeof input === 'number') return input >= GRADE_MIN && input <= GRADE_MAX ? input : NaN;
  const s = String(input).trim().replace(',', '.');
  if (s === '') return null;
  if (!/^\d+(\.\d*)?$/.test(s)) return NaN;
  const n = Number(s);
  return n >= GRADE_MIN && n <= GRADE_MAX ? n : NaN;
}

export const isGrade = (v: unknown): v is number => typeof v === 'number' && v >= GRADE_MIN && v <= GRADE_MAX;

export const round2 = (x: number): number => Math.round((x + EPS) * 100) / 100;
export const clampGrade = (x: number): number => Math.min(GRADE_MAX, Math.max(GRADE_MIN, x));

/** Round according to the setting: 'none' | '0.1' | '0.5'. */
export function roundGrade(x: number | null | undefined, mode: Rounding = 'none'): number | null {
  if (x == null || Number.isNaN(x)) return null;
  if (mode === '0.1') return Math.round((x + EPS) * 10) / 10;
  if (mode === '0.5') return Math.round((x + EPS) * 2) / 2;
  return x;
}

/** Half a rounding step: the raw value that still rounds up to a target. */
export function halfStep(mode: Rounding = 'none'): number {
  return mode === '0.1' ? 0.05 : mode === '0.5' ? 0.25 : 0;
}

export function mean(values: number[]): number | null {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

/** Graded entries of a row in relevant weeks, ordered by week. */
export function rowGrades(row: Row | null | undefined, weeks = 14): { week: number; value: number }[] {
  if (!row || row.type !== 'grade') return [];
  return weekList(weeks)
    .filter((w) => isRelevant(row, w) && isGrade(row.cells?.[w]))
    .map((w) => ({ week: w, value: row.cells[w] as number }));
}

export const rowAverage = (row: Row | null | undefined, weeks?: number): number | null => mean(rowGrades(row, weeks).map((g) => g.value));

/** Row ids a rule depends on. */
export function ruleRowIds(rule: VornoteRule | null | undefined): string[] {
  if (!rule) return [];
  if (rule.kind === 'average' || rule.kind === 'bonus') return rule.rowId ? [rule.rowId] : [];
  if (rule.kind === 'weighted') return (rule.parts || []).map((p) => p.rowId);
  return [];
}

export const ruleUsesRow = (rule: VornoteRule | null | undefined, rowId: string): boolean => ruleRowIds(rule).includes(rowId);

/** Vornote of a module according to its rule, rounded to 2 decimals. null if not computable. */
export function computeVornote(module: Module, weeks = 14): number | null {
  const rule: VornoteRule = module?.vornote ?? { kind: 'none' };
  const rowById = (id: string) => (module.rows || []).find((r) => r.id === id && r.type === 'grade');
  let v: number | null = null;
  switch (rule.kind) {
    case 'manual':
      v = isGrade(rule.value) ? rule.value : null;
      break;
    case 'average':
      v = rowAverage(rowById(rule.rowId), weeks);
      break;
    case 'bonus': {
      const avg = rowAverage(rowById(rule.rowId), weeks);
      const divisor = Number(rule.divisor) || 1;
      v = avg == null ? null : (avg + (Number(rule.bonus) || 0)) / divisor;
      break;
    }
    case 'weighted': {
      let sum = 0;
      let wsum = 0;
      for (const p of rule.parts || []) {
        const avg = rowAverage(rowById(p.rowId), weeks);
        const w = Number(p.weight) || 0;
        if (avg != null && w > 0) { sum += avg * w; wsum += w; }
      }
      v = wsum > 0 ? sum / wsum : null;
      break;
    }
    default:
      v = null;
  }
  return v == null ? null : round2(clampGrade(v));
}

export interface FinalGrade { vornote: number | null; exam: number | null; weight: number | null; raw: number | null; value: number | null }

/**
 * Final module grade. Endnote = w * Vornote + (1 - w) * Prüfung.
 * Without a Vornote rule the exam alone counts.
 * Returns { vornote, exam, weight, raw, value } — raw/value null when not computable.
 */
export function finalGrade(module: Module, { weeks = 14, rounding = 'none', exam }: { weeks?: number; rounding?: Rounding; exam?: number | null } = {}): FinalGrade {
  const vornote = computeVornote(module, weeks);
  const examNote = exam !== undefined ? exam : module?.pruefung?.note;
  const weight = module?.pruefung?.gewichtVornote;
  const noRule = (module?.vornote?.kind ?? 'none') === 'none';
  let raw: number | null = null;
  if (isGrade(examNote)) {
    if (noRule) raw = examNote;
    else if (vornote != null && typeof weight === 'number') raw = weight * vornote + (1 - weight) * examNote;
  }
  return { vornote, exam: isGrade(examNote) ? examNote : null, weight: typeof weight === 'number' ? weight : null, raw, value: roundGrade(raw, rounding) };
}

/**
 * Semester average of [{ grade, ects }]. ECTS-weighted when every item has ECTS,
 * otherwise unweighted (weighted: false, so the UI can show a hint).
 */
export function semesterAverage(items: { grade: number | null | undefined; ects?: number | null }[]): { value: number | null; weighted: boolean; count: number } {
  const valid = items.filter((i): i is { grade: number; ects?: number | null } => isGrade(i.grade));
  if (!valid.length) return { value: null, weighted: false, count: 0 };
  const allEcts = valid.every((i) => typeof i.ects === 'number' && i.ects > 0);
  if (allEcts) {
    const total = valid.reduce((a, i) => a + i.ects!, 0);
    return { value: valid.reduce((a, i) => a + i.grade * i.ects!, 0) / total, weighted: true, count: valid.length };
  }
  return { value: mean(valid.map((i) => i.grade)), weighted: false, count: valid.length };
}
