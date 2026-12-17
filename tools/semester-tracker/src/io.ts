// Import / export: JSON, CSV and the old Excel tracker.
import { DEFAULT_WEEKS, PALETTE, QUICK_LABELS, createModule, createRow, weekList } from './model.ts';
import { computeVornote, isGrade } from './grades.ts';
import { migrate } from './migrate.ts';
import type { CellValue, Module, RowType, Semester, State } from './types.ts';

export const exportJSON = (state: State): string => JSON.stringify({ ...state, exportedAt: new Date().toISOString() }, null, 2);

export function importJSON(text: string): State {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('Datei ist kein gültiges JSON'); }
  return migrate(raw);
}

const csvCell = (v: unknown): string => {
  const s = v == null ? '' : String(v);
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const num2 = (v: number | null | undefined): string => (v == null ? '' : String(Math.round(v * 1000) / 1000).replace('.', ','));

/** Grid per module, semicolon separated (Swiss/German Excel), with BOM. */
export function toCSV(semester: Semester): string {
  const weeks = weekList(semester.weeks);
  const lines: string[] = [];
  for (const m of semester.modules) {
    lines.push([m.kuerzel, ...weeks.map((w) => `W${w}`), 'Vornote'].map(csvCell).join(';'));
    m.rows.forEach((r, i) => {
      const cells = weeks.map((w) => {
        const v = r.cells[w];
        return v === 'done' ? '✓' : v === 'missed' ? '✗' : typeof v === 'number' ? num2(v) : '';
      });
      lines.push([r.label, ...cells, i === 0 ? num2(computeVornote(m, semester.weeks)) : ''].map(csvCell).join(';'));
    });
    lines.push('');
  }
  return `﻿${lines.join('\r\n')}`;
}

const TRUE_S = new Set(['true', 'wahr', '✓', '✔', 'x', 'ja']);
const FALSE_S = new Set(['false', 'falsch', '✗', '✘', 'nein']);
const knownLabels = new Set(QUICK_LABELS.map((l) => l.toLowerCase()));

/** A module while the old tracker is being parsed. */
interface ParsedModule { kuerzel: string; rows: { label: string; type: RowType; cells: Record<number, CellValue> }[]; vornote: number | null }

function classify(v: unknown): CellValue | null {
  if (v == null || v === '') return null;
  if (typeof v === 'boolean') return v ? 'done' : 'missed';
  if (typeof v === 'number') return v;
  const s = String(v).trim().toLowerCase();
  if (s === '' || /^w\d+$/.test(s)) return null;
  if (TRUE_S.has(s)) return 'done';
  if (FALSE_S.has(s)) return 'missed';
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

/**
 * Parse the old tracker from an array of rows (sheet_to_json with header: 1).
 * Column B: module name, then its row labels until the next module. C–P: weeks, Q: Vornote.
 * A line is a module header when it has no week data and its label is not a known row name.
 */
/** Number of week columns, taken from a header line "W1 … Wn" starting in column C (default 14). */
export function detectWeeks(aoa: readonly (readonly unknown[] | null | undefined)[] | null | undefined): number {
  for (const line of aoa || []) {
    let n = 0;
    while (new RegExp(`^w${n + 1}$`, 'i').test(String(line?.[2 + n] ?? '').trim())) n++;
    if (n > 0) return n;
  }
  return DEFAULT_WEEKS;
}

export function parseTrackerRows(aoa: readonly (readonly unknown[] | null | undefined)[] | null | undefined, weeks = detectWeeks(aoa)): Module[] {
  const modules: ParsedModule[] = [];
  let cur: ParsedModule | null = null;
  for (const line of aoa || []) {
    const label = line?.[1] == null ? '' : String(line[1]).trim();
    if (!label) continue;
    if (line!.slice(2, 2 + weeks).some((c) => /^w\d+$/i.test(String(c ?? '').trim()))) continue; // week header line
    const values = weekList(weeks).map((w) => classify(line![1 + w]));
    const hasData = values.some((v) => v != null);
    const q = classify(line![2 + weeks]);
    if (!hasData && !knownLabels.has(label.toLowerCase())) {
      cur = { kuerzel: label, rows: [], vornote: typeof q === 'number' && isGrade(q) ? q : null };
      modules.push(cur);
      continue;
    }
    if (!cur) { cur = { kuerzel: 'Import', rows: [], vornote: null }; modules.push(cur); }
    if (cur.vornote == null && typeof q === 'number' && isGrade(q)) cur.vornote = q;
    const isGradeRow = values.some((v) => typeof v === 'number' && v > 1);
    const cells: Record<number, CellValue> = {};
    values.forEach((v, i) => {
      if (isGradeRow && typeof v === 'number' && isGrade(v)) cells[i + 1] = v;
      if (!isGradeRow && (v === 'done' || v === 'missed')) cells[i + 1] = v;
      if (!isGradeRow && v === 1) cells[i + 1] = 'done';
      if (!isGradeRow && v === 0) cells[i + 1] = 'missed';
    });
    cur.rows.push({ label, type: isGradeRow ? 'grade' : 'check', cells });
  }
  return modules.map((m, i) => {
    const rows = m.rows.map((r) => createRow(r));
    const gradeRow = rows.find((r) => r.type === 'grade');
    let vornote: Module['vornote'] = { kind: 'none' };
    if (m.vornote != null) vornote = { kind: 'manual', value: Math.round(m.vornote * 100) / 100 };
    else if (gradeRow) vornote = { kind: 'average', rowId: gradeRow.id };
    return createModule({ kuerzel: m.kuerzel, color: PALETTE[i % PALETTE.length], rows, vornote });
  });
}

/** Read an .xlsx file. SheetJS is only downloaded when this is called. */
export async function readXlsx(file: File): Promise<{ weeks: number; modules: Module[] }> {
  // Literal specifier: TypeScript only rewrites non-literal dynamic imports. Types: src/sheetjs.d.ts.
  const XLSX = await import(/* @vite-ignore */ 'https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs');
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
  const weeks = detectWeeks(aoa);
  return { weeks, modules: parseTrackerRows(aoa, weeks) };
}

export function download(filename: string, content: string, type = 'application/json'): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
