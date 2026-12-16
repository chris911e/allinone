// Structural operations on modules / rows / semesters. They mutate the draft they are given
// (the store hands them a fresh clone) and return what the UI needs to report.
import { createModule, createRow, createSemester, uid } from './model.js';
import { ruleUsesRow } from './grades.js';

export const NEXT_CHECK = { null: 'done', done: 'missed', missed: null };
export const cycleCheck = (v) => NEXT_CHECK[v ?? null] ?? null;

export const findRow = (module, rowId) => module.rows.find((r) => r.id === rowId);

export function addRow(module, opts) {
  const row = createRow(opts);
  module.rows.push(row);
  return row;
}

export function renameRow(module, rowId, label) {
  const row = findRow(module, rowId);
  const clean = String(label ?? '').trim();
  if (row && clean) row.label = clean;
  return row;
}

/** Remove a row. If the Vornote rule uses it, the rule is reset to none. */
export function removeRow(module, rowId) {
  const index = module.rows.findIndex((r) => r.id === rowId);
  if (index < 0) return { removed: null, index: -1, ruleReset: false };
  const [removed] = module.rows.splice(index, 1);
  const ruleReset = ruleUsesRow(module.vornote, rowId);
  if (ruleReset) module.vornote = { kind: 'none' };
  return { removed, index, ruleReset };
}

/** Move an item inside an array from one index to another. */
export function reorder(list, from, to) {
  if (from < 0 || from >= list.length) return list;
  const t = Math.max(0, Math.min(list.length - 1, to));
  const [item] = list.splice(from, 1);
  list.splice(t, 0, item);
  return list;
}

export function moveRow(module, rowId, delta) {
  const i = module.rows.findIndex((r) => r.id === rowId);
  reorder(module.rows, i, i + delta);
}

export function duplicateRow(module, rowId) {
  const i = module.rows.findIndex((r) => r.id === rowId);
  if (i < 0) return null;
  const src = module.rows[i];
  const copy = { ...structuredClone(src), id: uid(), label: `${src.label} (Kopie)` };
  module.rows.splice(i + 1, 0, copy);
  return copy;
}

/** Number of non-empty cells; used to warn before a type change. */
export const filledCells = (row) => Object.values(row?.cells || {}).filter((v) => v != null).length;

/** Change row type; entries are cleared. Resets the rule if a grade row it used becomes a check row. */
export function changeRowType(module, rowId, type) {
  const row = findRow(module, rowId);
  if (!row || row.type === type) return { lost: 0, ruleReset: false };
  const lost = filledCells(row);
  row.type = type;
  row.cells = {};
  const ruleReset = type === 'check' && ruleUsesRow(module.vornote, rowId);
  if (ruleReset) module.vornote = { kind: 'none' };
  return { lost, ruleReset };
}

export function setActiveWeeks(module, rowId, weeks) {
  const row = findRow(module, rowId);
  if (!row) return;
  const list = [...new Set(weeks)].filter(Number.isInteger).sort((a, b) => a - b);
  if (list.length) row.activeWeeks = list;
  else delete row.activeWeeks;
}

export function setCell(module, rowId, week, value) {
  const row = findRow(module, rowId);
  if (!row) return;
  if (value == null) delete row.cells[week];
  else row.cells[week] = value;
}

/** Row structure without data, as stored in templates. */
export function moduleStructure(module) {
  const rowIndex = new Map(module.rows.map((r, i) => [r.id, i]));
  const rule = structuredClone(module.vornote ?? { kind: 'none' });
  if (rule.rowId) rule.rowIndex = rowIndex.get(rule.rowId);
  if (rule.parts) rule.parts = rule.parts.map((p) => ({ rowIndex: rowIndex.get(p.rowId), weight: p.weight }));
  delete rule.rowId;
  if (rule.kind === 'manual') rule.value = null;
  return {
    rows: module.rows.map((r) => ({ label: r.label, type: r.type, ...(r.activeWeeks ? { activeWeeks: [...r.activeWeeks] } : {}) })),
    vornote: rule,
    gewichtVornote: module.pruefung?.gewichtVornote ?? null,
  };
}

export function saveTemplate(module, name) {
  return { id: uid(), name: String(name || module.kuerzel).trim(), ...moduleStructure(module) };
}

/** Build a fresh module from a template (or structure), remapping rule references to the new row ids. */
export function moduleFromTemplate(tpl, overrides = {}) {
  const rows = (tpl?.rows || []).map((r) => createRow(r));
  let vornote = { kind: 'none' };
  const rule = tpl?.vornote;
  if (rule && rule.kind !== 'none') {
    vornote = structuredClone(rule);
    if ('rowIndex' in vornote) { vornote.rowId = rows[vornote.rowIndex]?.id; delete vornote.rowIndex; }
    if (vornote.parts) vornote.parts = vornote.parts.map((p) => ({ rowId: rows[p.rowIndex]?.id, weight: p.weight })).filter((p) => p.rowId);
    if ((vornote.kind === 'average' || vornote.kind === 'bonus') && !vornote.rowId) vornote = { kind: 'none' };
  }
  return createModule({ ...overrides, rows, vornote, pruefung: { gewichtVornote: tpl?.gewichtVornote ?? null, note: null } });
}

/** Copy a semester's structure without any entries (for the next semester). */
export function duplicateSemester(sem, name) {
  const modules = sem.modules.filter((m) => !m.archived).map((m) =>
    moduleFromTemplate(moduleStructure(m), { kuerzel: m.kuerzel, name: m.name, ects: m.ects, color: m.color }));
  return createSemester({ name: name || `${sem.name} (Kopie)`, startDate: sem.startDate, weeks: sem.weeks, modules });
}
