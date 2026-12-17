// Pure statistics over modules and their rows.
import { isRelevant, weekList } from './model.ts';
import { rowGrades, mean } from './grades.ts';
import type { Module, Row } from './types.ts';

export interface Counts { done: number; missed: number; rate: number | null }
export interface BacklogItem { moduleId: string; kuerzel: string; color: string; rowId: string; label: string; week: number }

const rate = (done: number, missed: number): number | null => (done + missed ? done / (done + missed) : null);

/** done / missed counts of a check row in relevant weeks. */
export function rowCounts(row: Row | null | undefined, weeks = 14): Counts {
  let done = 0;
  let missed = 0;
  if (row?.type === 'check') {
    for (const w of weekList(weeks)) {
      if (!isRelevant(row, w)) continue;
      const v = row.cells?.[w];
      if (v === 'done') done++;
      else if (v === 'missed') missed++;
    }
  }
  return { done, missed, rate: rate(done, missed) };
}

/** Completion of all check rows of a module. rate = done / (done + missed). */
export function moduleCompletion(module: Module | null | undefined, weeks = 14): Counts {
  let done = 0;
  let missed = 0;
  for (const r of module?.rows || []) {
    const c = rowCounts(r, weeks);
    done += c.done;
    missed += c.missed;
  }
  return { done, missed, rate: rate(done, missed) };
}

const labelKey = (l: string | null | undefined): string => String(l || '').trim().toLocaleLowerCase('de');

/** Completion per row label across modules ("Vorlesung 87 %"). Modules without the label do not count. */
export function labelCompletion(modules: Module[], weeks = 14): (Counts & { label: string; modules: number })[] {
  const map = new Map<string, { label: string; done: number; missed: number; modules: Set<string> }>();
  for (const m of modules) {
    for (const r of m.rows || []) {
      if (r.type !== 'check') continue;
      const k = labelKey(r.label);
      const e = map.get(k) || { label: r.label.trim(), done: 0, missed: 0, modules: new Set() };
      const c = rowCounts(r, weeks);
      e.done += c.done;
      e.missed += c.missed;
      e.modules.add(m.id);
      map.set(k, e);
    }
  }
  return [...map.values()].map((e) => ({ label: e.label, done: e.done, missed: e.missed, modules: e.modules.size, rate: rate(e.done, e.missed) }));
}

/** Per week: done / missed totals over all check rows. */
export function weeklyTotals(modules: Module[], weeks = 14): { week: number; done: number; missed: number }[] {
  return weekList(weeks).map((week) => {
    let done = 0;
    let missed = 0;
    for (const m of modules) {
      for (const r of m.rows || []) {
        if (r.type !== 'check' || !isRelevant(r, week)) continue;
        if (r.cells?.[week] === 'done') done++;
        else if (r.cells?.[week] === 'missed') missed++;
      }
    }
    return { week, done, missed };
  });
}

/**
 * Streak of weeks where everything was done (at least one ✓, no ✗).
 * Weeks without any entry are neutral. current = streak ending at the latest week with entries.
 */
export function streak(modules: Module[], weeks = 14, currentWeek = weeks): { current: number; best: number } {
  const last = Math.min(Math.max(currentWeek, 0), weeks);
  const totals = weeklyTotals(modules, weeks).slice(0, last);
  let run = 0;
  let best = 0;
  for (const t of totals) {
    if (t.missed > 0) run = 0;
    else if (t.done > 0) run++;
    best = Math.max(best, run);
  }
  return { current: run, best };
}

/** Missed items in the last `span` weeks (up to the current week) to catch up on. */
export function backlog(modules: Module[], weeks = 14, currentWeek = weeks, span = 2): BacklogItem[] {
  const to = Math.min(Math.max(currentWeek, 1), weeks);
  const from = Math.max(1, to - span + 1);
  const out: BacklogItem[] = [];
  for (const m of modules) {
    for (const r of m.rows || []) {
      if (r.type !== 'check') continue;
      for (let w = from; w <= to; w++) {
        if (isRelevant(r, w) && r.cells?.[w] === 'missed') {
          out.push({ moduleId: m.id, kuerzel: m.kuerzel, color: m.color, rowId: r.id, label: r.label, week: w });
        }
      }
    }
  }
  return out.sort((a, b) => b.week - a.week || a.kuerzel.localeCompare(b.kuerzel));
}

/** All grades of a module with best, mean and (population) standard deviation. */
export function gradeStats(module: Module | null | undefined, weeks = 14): { points: { week: number; value: number; label: string }[]; count: number; best: number | null; mean: number | null; sd: number | null } {
  const points: { week: number; value: number; label: string }[] = [];
  for (const r of module?.rows || []) {
    for (const g of rowGrades(r, weeks)) points.push({ ...g, label: r.label });
  }
  points.sort((a, b) => a.week - b.week);
  const values = points.map((p) => p.value);
  const avg = mean(values);
  const sd = values.length ? Math.sqrt(values.reduce((a, v) => a + (v - avg!) ** 2, 0) / values.length) : null;
  return { points, count: values.length, best: values.length ? Math.max(...values) : null, mean: avg, sd };
}
