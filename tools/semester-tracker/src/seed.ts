// Initial state for a fresh start: one empty semester, named and dated after the current ZHAW semester.
import { DEFAULT_SETTINGS, SCHEMA_VERSION, createSemester } from './model.ts';
import type { State } from './types.ts';

/** Monday of ISO calendar week `week` in `year`, as 'YYYY-MM-DD'. */
export function mondayOfIsoWeek(year: number, week: number): string {
  const jan4 = new Date(Date.UTC(year, 0, 4)); // always in ISO week 1
  const monday = Date.UTC(year, 0, 4 - ((jan4.getUTCDay() + 6) % 7) + (week - 1) * 7);
  return new Date(monday).toISOString().slice(0, 10);
}

/**
 * The semester `today` falls in: HS starts in calendar week 38 and runs into January,
 * FS starts in week 8. Only a starting point; name and start date can be changed in Einstellungen.
 */
export function currentSemester(today: Date = new Date()): { name: string; startDate: string } {
  const month = today.getMonth();
  const year = today.getFullYear();
  if (month >= 1 && month <= 6) return { name: `FS${String(year).slice(-2)}`, startDate: mondayOfIsoWeek(year, 8) };
  const hsYear = month === 0 ? year - 1 : year;
  return { name: `HS${String(hsYear).slice(-2)}`, startDate: mondayOfIsoWeek(hsYear, 38) };
}

export function freshState(today: Date = new Date()): State {
  const sem = createSemester(currentSemester(today));
  return { schemaVersion: SCHEMA_VERSION, activeSemesterId: sem.id, settings: structuredClone(DEFAULT_SETTINGS), semesters: [sem], templates: [] };
}
