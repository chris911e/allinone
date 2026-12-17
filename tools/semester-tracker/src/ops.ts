// Structural operations on modules / rows / semesters. They mutate the draft they are given
// (the store hands them a fresh clone) and return what the UI needs to report.
import { createModule, createRow, createSemester, uid } from './model.ts';
import { ruleUsesRow } from './grades.ts';
import type { CellValue, CheckValue, Module, ModuleStructure, Row, RowType, Semester, Template } from './types.ts';

export const NEXT_CHECK: Record<string, CheckValue | null> = { null: 'done', done: 'missed', missed: null };
export const cycleCheck = (v: CellValue | null | undefined): CheckValue | null => NEXT_CHECK[v ?? null as never] ?? null;

export const findRow = (module: Module, rowId: string | undefined): Row | undefined => module.rows.find((r) => r.id === rowId);

export function addRow(module: Module, opts?: Parameters<typeof createRow>[0]): Row {
  const row = createRow(opts);
  module.rows.push(row);
  return row;
}

export function renameRow(module: Module, rowId: string, label: string | null | undefined): Row | undefined {
  const row = findRow(module, rowId);
  const clean = String(label ?? '').trim();
  if (row && clean) row.label = clean;
  return row;
}

/** Remove a row. If the Vornote rule uses it, the rule is reset to none. */
export function removeRow(module: Module, rowId: string): { removed: Row | null; index: number; ruleReset: boolean } {
  const index = module.rows.findIndex((r) => r.id === rowId);
  if (index < 0) return { removed: null, index: -1, ruleReset: false };
  const [removed] = module.rows.splice(index, 1);
  const ruleReset = ruleUsesRow(module.vornote, rowId);
  if (ruleReset) module.vornote = { kind: 'none' };
  return { removed, index, ruleReset };
}

/** Move an item inside an array from one index to another. */
export function reorder<T>(list: T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length) return list;
  const t = Math.max(0, Math.min(list.length - 1, to));
  const [item] = list.splice(from, 1);
  list.splice(t, 0, item);
  return list;
}

export function moveRow(module: Module, rowId: string, delta: number): void {
  const i = module.rows.findIndex((r) => r.id === rowId);
  reorder(module.rows, i, i + delta);
}

export function duplicateRow(module: Module, rowId: string): Row | null {
  const i = module.rows.findIndex((r) => r.id === rowId);
  if (i < 0) return null;
  const src = module.rows[i];
  const copy = { ...structuredClone(src), id: uid(), label: `${src.label} (Kopie)` };
  module.rows.splice(i + 1, 0, copy);
  return copy;
}

/** Number of non-empty cells; used to warn before a type change. */
export const filledCells = (row: Row | null | undefined): number => Object.values(row?.cells || {}).filter((v) => v != null).length;

/** Change row type; entries are cleared. Resets the rule if a grade row it used becomes a check row. */
export function changeRowType(module: Module, rowId: string, type: RowType): { lost: number; ruleReset: boolean } {
  const row = findRow(module, rowId);
  if (!row || row.type === type) return { lost: 0, ruleReset: false };
  const lost = filledCells(row);
  row.type = type;
  row.cells = {};
  const ruleReset = type === 'check' && ruleUsesRow(module.vornote, rowId);
  if (ruleReset) module.vornote = { kind: 'none' };
  return { lost, ruleReset };
}

export function setActiveWeeks(module: Module, rowId: string, weeks: number[]): void {
  const row = findRow(module, rowId);
  if (!row) return;
  const list = [...new Set(weeks)].filter(Number.isInteger).sort((a, b) => a - b);
  if (list.length) row.activeWeeks = list;
  else delete row.activeWeeks;
}

export function setCell(module: Module, rowId: string, week: number, value: CellValue | null): void {
  const row = findRow(module, rowId);
  if (!row) return;
  if (value == null) delete row.cells[week];
  else row.cells[week] = value;
}

/** Row structure without data, as stored in templates. */
export function moduleStructure(module: Module): ModuleStructure {
  const rowIndex = new Map(module.rows.map((r, i) => [r.id, i]));
  // Converted in place from a VornoteRule (row ids) into a TemplateRule (row indices).
  const rule: any = structuredClone(module.vornote ?? { kind: 'none' });
  if (rule.rowId) rule.rowIndex = rowIndex.get(rule.rowId);
  if (rule.parts) rule.parts = rule.parts.map((p: { rowId: string; weight: number }) => ({ rowIndex: rowIndex.get(p.rowId), weight: p.weight }));
  delete rule.rowId;
  if (rule.kind === 'manual') rule.value = null;
  return {
    rows: module.rows.map((r) => ({ label: r.label, type: r.type, ...(r.activeWeeks ? { activeWeeks: [...r.activeWeeks] } : {}) })),
    vornote: rule,
    gewichtVornote: module.pruefung?.gewichtVornote ?? null,
  };
}

export function saveTemplate(module: Module, name: string | null | undefined): Template {
  return { id: uid(), name: String(name || module.kuerzel).trim(), ...moduleStructure(module) };
}

/** Build a fresh module from a template (or structure), remapping rule references to the new row ids. */
export function moduleFromTemplate(tpl: ModuleStructure | null | undefined, overrides: Parameters<typeof createModule>[0] = {}): Module {
  const rows = (tpl?.rows || []).map((r) => createRow(r));
  // Converted in place from a TemplateRule (row indices) back into a VornoteRule (row ids).
  let vornote: any = { kind: 'none' };
  const rule = tpl?.vornote;
  if (rule && rule.kind !== 'none') {
    vornote = structuredClone(rule);
    if ('rowIndex' in vornote) { vornote.rowId = rows[vornote.rowIndex]?.id; delete vornote.rowIndex; }
    if (vornote.parts) vornote.parts = vornote.parts.map((p: any) => ({ rowId: rows[p.rowIndex]?.id, weight: p.weight })).filter((p: any) => p.rowId);
    if ((vornote.kind === 'average' || vornote.kind === 'bonus') && !vornote.rowId) vornote = { kind: 'none' };
  }
  return createModule({ ...overrides, rows, vornote, pruefung: { gewichtVornote: tpl?.gewichtVornote ?? null, note: null } });
}

/** Copy a semester's structure without any entries (for the next semester). */
export function duplicateSemester(sem: Semester, name?: string): Semester {
  const modules = sem.modules.filter((m) => !m.archived).map((m) =>
    moduleFromTemplate(moduleStructure(m), { kuerzel: m.kuerzel, name: m.name, ects: m.ects, color: m.color }));
  return createSemester({ name: name || `${sem.name} (Kopie)`, startDate: sem.startDate, weeks: sem.weeks, modules });
}
