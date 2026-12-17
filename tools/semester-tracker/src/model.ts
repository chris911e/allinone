// Constants, factories and small helpers shared by logic and UI. No DOM here.
import type { AmpelClass, CellValue, Module, Pruefung, Row, RowType, Semester, Settings, Thresholds, VornoteRule } from './types.ts';

export const SCHEMA_VERSION = 1;
export const DEFAULT_WEEKS = 14;
export const DEFAULT_START = '2026-09-14';
export const GRADE_MIN = 1;
export const GRADE_MAX = 6;
export const GRADE_PASS = 4;
/** Used in forecasts when a module has no exam weighting yet. Always shown as an assumption. */
export const ASSUMED_WEIGHT = 0.3;

export const QUICK_LABELS = [
  'Vorlesung', 'Spick', 'Übungen', 'Praktikum', 'Labor', 'Abgabe',
  'Quiz', 'Kurztest', 'Bewertet', 'Handout', 'LNW',
];
/** Labels that are usually graded; used to preselect the row type. */
export const GRADE_LABELS = ['Kurztest', 'Bewertet'];

export const PALETTE = ['#8A9A7B', '#C9785D', '#C8A97E', '#7D8FA3', '#A3876A', '#9C7FA0', '#6F9C95', '#B5946B'];

export const DEFAULT_SETTINGS: Settings = {
  rounding: 'none', // 'none' | '0.1' | '0.5'
  theme: 'system', // 'system' | 'light' | 'dark'
  thresholds: { good: 5, ok: 4 },
};

export const uid = () => Math.random().toString(36).slice(2, 10);

export function createRow({ label = 'Zeile', type = 'check', activeWeeks, cells = {} }: { label?: string; type?: RowType; activeWeeks?: number[]; cells?: Record<number, CellValue> } = {}): Row {
  const row: Row = { id: uid(), label, type, cells: { ...cells } };
  if (Array.isArray(activeWeeks) && activeWeeks.length) row.activeWeeks = [...activeWeeks].sort((a, b) => a - b);
  return row;
}

export function createModule({ kuerzel = 'NEU', name = '', ects = null, color = PALETTE[0], rows = [], vornote = { kind: 'none' }, pruefung }: { kuerzel?: string; name?: string; ects?: number | null; color?: string; rows?: Row[]; vornote?: VornoteRule; pruefung?: Pruefung } = {}): Module {
  return {
    id: uid(), kuerzel, name, ects, color, rows, vornote,
    pruefung: pruefung ?? { gewichtVornote: null, note: null },
    archived: false, collapsed: false,
  };
}

export function createSemester({ name = 'Neues Semester', startDate = DEFAULT_START, weeks = DEFAULT_WEEKS, modules = [] }: { name?: string; startDate?: string; weeks?: number; modules?: Module[] } = {}): Semester {
  return { id: uid(), name, startDate, weeks, archived: false, modules };
}

export const range = (a: number, b: number): number[] => Array.from({ length: b - a + 1 }, (_, i) => a + i);
export const weekList = (weeks: number): number[] => range(1, weeks);

/** Is this week relevant for the row (inside activeWeeks, if any)? */
export function isRelevant(row: Pick<Row, 'activeWeeks'>, week: number): boolean {
  return !row.activeWeeks || row.activeWeeks.length === 0 || row.activeWeeks.includes(week);
}

function parseLocalDate(iso: string | null | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}

/**
 * Semester week for a date. 0 = before the start, weeks + 1 = after the end.
 * Days are counted in local time so DST does not shift the week.
 */
export function weekOf(startDate: string, date: Date = new Date(), weeks: number = DEFAULT_WEEKS): number {
  const start = parseLocalDate(startDate);
  if (!start) return 1;
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const days = Math.round(((d as unknown as number) - (start as unknown as number)) / 864e5);
  if (days < 0) return 0;
  return Math.min(Math.floor(days / 7) + 1, weeks + 1);
}

/** Traffic light class for a grade. */
export function ampel(value: number | null | undefined, thresholds: Thresholds = DEFAULT_SETTINGS.thresholds): AmpelClass | null {
  if (value == null || Number.isNaN(value)) return null;
  if (value >= thresholds.good) return 'good';
  if (value >= thresholds.ok) return 'ok';
  return 'bad';
}

export const fmt = (v: number | null | undefined, digits = 2): string => (v == null || Number.isNaN(v) ? '–' : v.toFixed(digits));
export const pct = (r: number | null | undefined): string => (r == null ? '–' : `${Math.round(r * 100)} %`);
