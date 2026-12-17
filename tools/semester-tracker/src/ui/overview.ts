// Main view: one card per module with its own rows × weeks grid.
import { h, $, $$, icons, fmtCell, plural } from './dom.ts';
import { ring } from './charts.ts';
import { openMenu, confirmDialog, activeWeeksDialog, moduleDialog, promptDialog } from './dialogs.ts';
import { toast } from './toast.ts';
import { GRADE_LABELS, PALETTE, QUICK_LABELS, ampel, fmt, isRelevant, pct, weekList } from '../model.ts';
import { computeVornote, finalGrade, parseGrade, ruleUsesRow, semesterAverage } from '../grades.ts';
import { backlog, moduleCompletion } from '../stats.ts';
import { addRow, changeRowType, cycleCheck, duplicateRow, filledCells, findRow, moveRow, removeRow, renameRow, reorder, saveTemplate, setActiveWeeks, setCell } from '../ops.ts';
import type { Child } from './dom.ts';
import type { AmpelClass, CellValue, Ctx, Module, Row, RowType, Thresholds } from '../types.ts';

type Drag = { type: 'row'; mid: string; rid: string } | { type: 'module'; mid: string };
/** Cell data attributes, all set by cell(). */
type CellData = { fkey: string; r: string; w: string; mid: string; rid: string };

const ui: { addOpen: Set<string>; pop: string | null; roving: Record<string, string>; drag: Drag | null } = { addOpen: new Set(), pop: null, roving: {}, drag: null };
const AMPEL_TEXT: Record<AmpelClass, string> = { good: 'gut', ok: 'genügend', bad: 'ungenügend' };

export const badge = (value: number | null | undefined, thresholds: Thresholds) => {
  const a = ampel(value, thresholds);
  return a && h('span', { class: `badge badge-${a}` }, AMPEL_TEXT[a]);
};

function ruleText(m: Module): string {
  const r = m.vornote;
  const label = (id: string | undefined) => findRow(m, id)?.label ?? '?';
  switch (r.kind) {
    case 'manual': return 'manuell eingetragen';
    case 'average': return `Ø ${label(r.rowId)}`;
    case 'bonus': return `(Ø ${label(r.rowId)} + ${r.bonus}) / ${r.divisor}`;
    case 'weighted': return `gewichtet aus ${plural(r.parts.length, 'Zeile', 'Zeilen')}`;
    default: return 'keine Vornote';
  }
}

/* ---------- summary ---------- */

function summary(ctx: Ctx, mods: Module[]): HTMLElement {
  const { sem, cw, settings } = ctx;
  const weeks = sem.weeks;
  const vAvg = semesterAverage(mods.map((m) => ({ grade: computeVornote(m, weeks), ects: m.ects })));
  const fAvg = semesterAverage(mods.map((m) => ({ grade: finalGrade(m, { weeks, rounding: settings.rounding }).value, ects: m.ects })));
  let done = 0;
  let missed = 0;
  for (const m of mods) { const c = moduleCompletion(m, weeks); done += c.done; missed += c.missed; }
  const back = backlog(mods, weeks, cw).length;
  const weekText = cw < 1 ? 'vor Start' : cw > weeks ? 'vorbei' : `W${cw}`;
  const tile = (label: string, value: string, sub: Child, extra?: Child) => h('div', { class: 'tile' }, h('span', { class: 'tile-label' }, label), h('strong', { class: 'tile-value num' }, value), sub && h('small', { class: 'tile-sub' }, sub), extra);
  return h('section', { class: 'tiles', 'aria-label': 'Zusammenfassung' },
    tile('Woche', weekText, cw >= 1 && cw <= weeks ? `von ${weeks}` : `Start ${new Date(sem.startDate).toLocaleDateString('de-CH')}`),
    tile('Ø Vornoten', fmt(vAvg.value), vAvg.count ? (vAvg.weighted ? 'ECTS-gewichtet' : 'ungewichtet, ECTS fehlen') : 'noch keine', badge(vAvg.value, settings.thresholds)),
    fAvg.count > 0 && tile('Ø Endnoten', fmt(fAvg.value), fAvg.weighted ? 'ECTS-gewichtet' : 'ungewichtet', badge(fAvg.value, settings.thresholds)),
    tile('Erledigt', pct(done + missed ? done / (done + missed) : null), `${done} ✓ · ${missed} ✗`),
    tile('Rückstand', String(back), back ? h('a', { href: '#/stats' }, 'letzte 2 Wochen ansehen') : 'alles nachgeholt'));
}

/* ---------- grid ---------- */

function cellLabel(m: Module, row: Row, w: number, v: CellValue | undefined, relevant: boolean): string {
  const state = !relevant ? 'nicht relevant' : row.type === 'grade' ? (v == null ? 'keine Note' : `Note ${fmtCell(v as number)}`) : v === 'done' ? 'erledigt' : v === 'missed' ? 'verpasst' : 'offen';
  return `${m.kuerzel}, ${row.label}, Woche ${w}: ${state}`;
}

function cell(ctx: Ctx, m: Module, row: Row, r: number, w: number): HTMLElement {
  const v = row.cells[w];
  const relevant = isRelevant(row, w);
  const fkey = `c:${m.id}:${row.id}:${w}`;
  const cls = ['cell', `t-${row.type}`, w === ctx.cw && 'is-current', w > ctx.cw && 'is-future', !relevant && 'is-off', ui.pop === fkey && 'pop', v === 'done' && 'is-done', v === 'missed' && 'is-missed'].filter(Boolean).join(' ');
  let content: Element | null = null;
  if (relevant) {
    if (row.type === 'check') content = v === 'done' ? icons.check() : v === 'missed' ? icons.cross() : h('span', { class: 'dot', 'aria-hidden': 'true' });
    else content = v == null ? h('span', { class: 'dot', 'aria-hidden': 'true' }) : h('span', { class: 'grade num' }, fmtCell(v as number));
  }
  return h('td', {
    class: cls, role: 'gridcell', tabindex: ui.roving[m.id] === fkey ? '0' : '-1', 'data-fkey': fkey, 'data-r': r, 'data-w': w,
    'data-mid': m.id, 'data-rid': row.id, 'aria-label': cellLabel(m, row, w, v, relevant), 'aria-disabled': relevant ? null : 'true',
    title: relevant ? null : 'Nicht relevant (aktive Wochen)',
  }, content);
}

function activate(ctx: Ctx, td: HTMLElement, initial?: string): void {
  const { mid, rid } = td.dataset as CellData;
  const w = +td.dataset.w!;
  const m = ctx.sem.modules.find((x) => x.id === mid);
  const row = m && findRow(m, rid);
  if (!row || !isRelevant(row, w)) return;
  if (row.type === 'check') {
    const next = cycleCheck(row.cells[w]);
    ui.pop = next === 'done' ? td.dataset.fkey! : null;
    ctx.updateModule(mid, (mm) => setCell(mm, rid, w, next));
    ui.pop = null;
  } else editGrade(ctx, td, row, initial);
}

function editGrade(ctx: Ctx, td: HTMLElement, row: Row, initial?: string): void {
  const { mid, rid } = td.dataset as CellData;
  const w = +td.dataset.w!;
  const cur = row.cells[w] ?? null;
  const input = h('input', { class: 'cell-input num', inputmode: 'decimal', autocomplete: 'off', maxlength: 6, 'aria-label': `Note Woche ${w} (1 bis 6)`, value: initial ?? (cur == null ? '' : String(cur)) });
  td.replaceChildren(input);
  td.classList.add('is-editing');
  input.focus();
  if (initial == null) input.select();
  let finished = false;
  const finish = (save: boolean, { fromBlur = false, move = 0 } = {}) => {
    if (finished) return;
    const v = parseGrade(input.value);
    if (save && Number.isNaN(v)) {
      if (fromBlur) { finished = true; ctx.rerender(); toast('Ungültige Note verworfen', { hint: 'Erlaubt sind Werte von 1 bis 6, z. B. 5,5' }); return; }
      input.setAttribute('aria-invalid', 'true');
      toast('Note zwischen 1 und 6, z. B. 5,5');
      return;
    }
    finished = true;
    const focus = move ? `c:${mid}:${rid}:${Math.min(ctx.sem.weeks, Math.max(1, w + move))}` : td.dataset.fkey;
    if (!save || v === cur) ctx.rerender({ focus: fromBlur ? undefined : focus });
    else ctx.updateModule(mid, (m) => setCell(m, rid, w, v), { focus: fromBlur ? undefined : focus });
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    else if (e.key === 'Tab') { e.preventDefault(); finish(true, { move: e.shiftKey ? -1 : 1 }); }
  });
  input.addEventListener('blur', () => finish(true, { fromBlur: true }));
}

function gridKeys(ctx: Ctx, e: KeyboardEvent) {
  const td = (e.target as Element).closest?.<HTMLElement>('td.cell');
  if (!td) return;
  const table = td.closest('table')!;
  const r = +td.dataset.r!;
  const w = +td.dataset.w!;
  const go = (rr: number, ww: number) => {
    const t = $(`td[data-r="${rr}"][data-w="${ww}"]`, table);
    if (t) { e.preventDefault(); t.focus(); }
  };
  switch (e.key) {
    case 'ArrowRight': return go(r, w + 1);
    case 'ArrowLeft': return go(r, w - 1);
    case 'ArrowDown': return go(r + 1, w);
    case 'ArrowUp': return go(r - 1, w);
    case 'Home': return go(r, 1);
    case 'End': return go(r, ctx.sem.weeks);
    case ' ':
    case 'Enter':
      e.preventDefault();
      return activate(ctx, td);
    case 'Delete':
    case 'Backspace': {
      e.preventDefault();
      if (td.getAttribute('aria-disabled')) return;
      return ctx.updateModule(td.dataset.mid!, (m) => setCell(m, td.dataset.rid!, w, null));
    }
    default:
      if (/^[1-6.,]$/.test(e.key) && td.classList.contains('t-grade') && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        activate(ctx, td, e.key);
      }
  }
}

/* ---------- rows ---------- */

function startRename(ctx: Ctx, m: Module, row: Row, th: HTMLElement): void {
  const span = $('.row-label', th)!;
  const input = h('input', { class: 'rename-input', value: row.label, 'aria-label': 'Zeilenname', maxlength: 40 });
  span.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (save: boolean) => {
    if (done) return;
    done = true;
    const val = input.value.trim();
    if (save && val && val !== row.label) ctx.updateModule(m.id, (mm) => renameRow(mm, row.id, val), { focus: `rm:${row.id}` });
    else ctx.rerender({ focus: `rm:${row.id}` });
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
}

async function changeType(ctx: Ctx, m: Module, row: Row): Promise<void> {
  const to: RowType = row.type === 'grade' ? 'check' : 'grade';
  const n = filledCells(row);
  const usedInRule = to === 'check' && ruleUsesRow(m.vornote, row.id);
  if (n || usedInRule) {
    const ok = await confirmDialog({
      title: `„${row.label}“ zu ${to === 'grade' ? 'Note' : 'Abhaken'} ändern?`,
      text: [n && `${plural(n, 'vorhandener Eintrag geht', 'vorhandene Einträge gehen')} verloren.`, usedInRule && 'Die Zeile wird in der Vornote-Regel verwendet; die Regel wird auf „keine Vornote“ zurückgesetzt.'].filter(Boolean).join(' '),
      confirmLabel: 'Typ ändern',
      danger: true,
    });
    if (!ok) return;
  }
  const res = ctx.updateModule(m.id, (mm) => changeRowType(mm, row.id, to), { undoable: true });
  toast(`„${row.label}“ ist jetzt ${to === 'grade' ? 'eine Noten-Zeile' : 'eine Abhak-Zeile'}`, { undo: n || res?.ruleReset ? () => ctx.store.undo() : null });
}

function removeRowWithUndo(ctx: Ctx, m: Module, row: Row): void {
  const res = ctx.updateModule(m.id, (mm) => removeRow(mm, row.id), { undoable: true });
  toast(`Zeile „${row.label}“ entfernt`, {
    undo: () => ctx.store.undo(),
    hint: res?.ruleReset ? 'Sie war Teil der Vornote-Regel: Regel auf „keine Vornote“ zurückgesetzt.' : null,
  });
}

function rowMenu(ctx: Ctx, m: Module, row: Row, i: number, btn: HTMLElement): void {
  const th = btn.closest('th')!;
  openMenu(btn, [
    { label: 'Umbenennen', onSelect: () => startRename(ctx, m, row, th) },
    { label: row.type === 'grade' ? 'Typ ändern: Abhaken ✓/✗' : 'Typ ändern: Note', onSelect: () => changeType(ctx, m, row) },
    { label: 'Aktive Wochen…', onSelect: async () => { const weeks = await activeWeeksDialog(row, ctx.sem.weeks); if (weeks) ctx.updateModule(m.id, (mm) => setActiveWeeks(mm, row.id, weeks), { focus: `rm:${row.id}` }); } },
    'sep',
    { label: 'Nach oben', disabled: i === 0, onSelect: () => ctx.updateModule(m.id, (mm) => moveRow(mm, row.id, -1), { focus: `rm:${row.id}` }) },
    { label: 'Nach unten', disabled: i === m.rows.length - 1, onSelect: () => ctx.updateModule(m.id, (mm) => moveRow(mm, row.id, 1), { focus: `rm:${row.id}` }) },
    { label: 'Duplizieren', onSelect: () => ctx.updateModule(m.id, (mm) => duplicateRow(mm, row.id)) },
    'sep',
    { label: 'Entfernen', danger: true, onSelect: () => removeRowWithUndo(ctx, m, row) },
  ], `Aktionen für Zeile ${row.label}`);
}

function clearDrop(): void {
  $$('.drop-before, .drop-after').forEach((el) => el.classList.remove('drop-before', 'drop-after'));
}

function dropSide(e: DragEvent, el: HTMLElement): 'before' | 'after' {
  const r = el.getBoundingClientRect();
  return e.clientY < r.top + r.height / 2 ? 'before' : 'after';
}

function rowTr(ctx: Ctx, m: Module, row: Row, i: number): HTMLElement {
  const weeks = weekList(ctx.sem.weeks);
  const grip = h('span', { class: 'grip', draggable: 'true', title: 'Ziehen zum Umsortieren', 'aria-hidden': 'true' }, icons.grip());
  const tr = h('tr', { 'data-rid': row.id },
    h('th', { scope: 'row', class: 'row-head' }, h('div', { class: 'rh' },
      grip,
      h('span', { class: 'row-label', title: 'Doppelklick zum Umbenennen', onDblclick: (e) => startRename(ctx, m, row, e.currentTarget.closest('th')!) }, row.label),
      row.type === 'grade' && h('span', { class: 'row-type' }, 'Note'),
      row.activeWeeks && h('span', { class: 'row-type', title: `Aktiv in W${row.activeWeeks.join(', W')}` }, `${row.activeWeeks.length}/${ctx.sem.weeks}`),
      h('button', { type: 'button', class: 'btn-icon row-menu-btn', 'data-fkey': `rm:${row.id}`, 'aria-label': `Aktionen für Zeile ${row.label}`, 'aria-haspopup': 'menu', onClick: (e) => rowMenu(ctx, m, row, i, e.currentTarget) }, icons.dots()))),
    weeks.map((w) => cell(ctx, m, row, i, w)));
  grip.addEventListener('dragstart', (e) => {
    ui.drag = { type: 'row', mid: m.id, rid: row.id };
    e.dataTransfer!.effectAllowed = 'move';
    e.dataTransfer!.setData('text/plain', row.label);
    e.dataTransfer!.setDragImage(tr, 20, 16);
    tr.classList.add('dragging');
  });
  grip.addEventListener('dragend', () => { ui.drag = null; tr.classList.remove('dragging'); clearDrop(); });
  tr.addEventListener('dragover', (e) => {
    if (ui.drag?.type !== 'row' || ui.drag.mid !== m.id) return;
    e.preventDefault();
    clearDrop();
    tr.classList.add(`drop-${dropSide(e, tr)}`);
  });
  tr.addEventListener('drop', (e) => {
    if (ui.drag?.type !== 'row' || ui.drag.mid !== m.id) return;
    e.preventDefault();
    const side = dropSide(e, tr);
    const { rid } = ui.drag;
    ctx.updateModule(m.id, (mm) => {
      const from = mm.rows.findIndex((r) => r.id === rid);
      let to = mm.rows.findIndex((r) => r.id === row.id) + (side === 'after' ? 1 : 0);
      if (from < to) to--;
      reorder(mm.rows, from, to);
    });
  });
  return tr;
}

function grid(ctx: Ctx, m: Module): HTMLElement {
  const weeks = weekList(ctx.sem.weeks);
  if (!m.rows.length) return h('p', { class: 'empty' }, 'Noch keine Zeilen. Füge unten eine hinzu: z. B. Vorlesung, Praktikum oder Kurztest.');
  const firstRow = m.rows[0].id;
  const cw = Math.min(Math.max(ctx.cw, 1), ctx.sem.weeks);
  if (!ui.roving[m.id] || !ui.roving[m.id].startsWith(`c:${m.id}:`) || !m.rows.some((r) => ui.roving[m.id].includes(`:${r.id}:`))) ui.roving[m.id] = `c:${m.id}:${firstRow}:${cw}`;
  const table = h('table', { class: 'grid', role: 'grid', 'aria-label': `Wochenraster ${m.kuerzel}` },
    h('thead', null, h('tr', null,
      h('th', { scope: 'col', class: 'corner' }, h('span', { class: 'sr-only' }, 'Zeile')),
      weeks.map((w) => h('th', { scope: 'col', class: [w === ctx.cw && 'is-current', w > ctx.cw && 'is-future'].filter(Boolean).join(' ') || null, 'aria-label': `Woche ${w}${w === ctx.cw ? ' (aktuell)' : ''}` }, `W${w}`)))),
    h('tbody', null, m.rows.map((row, i) => rowTr(ctx, m, row, i))));
  table.addEventListener('click', (e) => {
    const td = (e.target as Element).closest<HTMLElement>('td.cell');
    if (td && !td.classList.contains('is-editing')) activate(ctx, td);
  });
  table.addEventListener('keydown', (e) => gridKeys(ctx, e));
  table.addEventListener('focusin', (e) => {
    const td = (e.target as Element).closest<HTMLElement>('td.cell');
    if (!td) return;
    $$('td.cell[tabindex="0"]', table).forEach((c) => c !== td && c.setAttribute('tabindex', '-1'));
    td.setAttribute('tabindex', '0');
    ui.roving[m.id] = td.dataset.fkey!;
  });
  return h('div', { class: 'grid-wrap' }, table);
}

/* ---------- add row ---------- */

function addRowArea(ctx: Ctx, m: Module): HTMLElement {
  if (!ui.addOpen.has(m.id)) {
    return h('button', { type: 'button', class: 'btn btn-ghost add-row', 'data-fkey': `ar:${m.id}`, onClick: () => { ui.addOpen.add(m.id); ctx.rerender({ focus: `ai:${m.id}` }); } }, icons.plus(), 'Zeile');
  }
  const input = h('input', { type: 'text', list: 'quick-labels', placeholder: 'Name, z. B. Praktikum', 'data-fkey': `ai:${m.id}`, maxlength: 40, autocomplete: 'off', 'aria-label': 'Name der neuen Zeile' });
  const radio = (val: RowType, label: string) => h('label', { class: 'seg' }, h('input', { type: 'radio', name: `type-${m.id}`, value: val, checked: val === 'check' }), h('span', null, label));
  const seg = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': 'Typ' }, radio('check', 'Abhaken ✓/✗'), radio('grade', 'Note'));
  const setType = (t: RowType) => { $$<HTMLInputElement>('input', seg).forEach((r) => { r.checked = r.value === t; }); };
  input.addEventListener('input', () => { if (GRADE_LABELS.includes(input.value.trim())) setType('grade'); });
  const present = new Set(m.rows.map((r) => r.label.toLowerCase()));
  const close = () => { ui.addOpen.delete(m.id); ctx.rerender({ focus: `ar:${m.id}` }); };
  const form = h('form', { class: 'add-form', onSubmit: (e) => {
    e.preventDefault();
    const label = input.value.trim();
    if (!label) { input.focus(); input.setAttribute('aria-invalid', 'true'); return; }
    const type = $<HTMLInputElement>('input:checked', seg)?.value as RowType ?? 'check';
    ctx.updateModule(m.id, (mm) => addRow(mm, { label, type }), { focus: `ai:${m.id}` });
  } },
  h('div', { class: 'add-line' }, input, seg,
    h('button', { type: 'submit', class: 'btn btn-primary' }, 'Hinzufügen'),
    h('button', { type: 'button', class: 'btn btn-ghost', onClick: close }, 'Fertig')),
  h('div', { class: 'chip-row', 'aria-label': 'Schnellauswahl' }, QUICK_LABELS.map((l) => h('button', {
    type: 'button', class: present.has(l.toLowerCase()) ? 'chip is-present' : 'chip',
    onClick: () => { input.value = l; setType(GRADE_LABELS.includes(l) ? 'grade' : 'check'); input.focus(); },
  }, l))));
  form.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
  return form;
}

/* ---------- module card ---------- */

async function editModule(ctx: Ctx, m: Module): Promise<void> {
  const fields = await moduleDialog({ module: m, weeks: ctx.sem.weeks });
  if (fields) ctx.updateModule(m.id, (mm) => Object.assign(mm, fields), { focus: `me:${m.id}` });
}

function moveModule(ctx: Ctx, m: Module, delta: number): void {
  ctx.update((sem) => {
    const list = sem.modules;
    const visible = list.filter((x) => !x.archived);
    const i = visible.findIndex((x) => x.id === m.id);
    const target = visible[i + delta];
    if (!target) return;
    reorder(list, list.findIndex((x) => x.id === m.id), list.findIndex((x) => x.id === target.id));
  }, { focus: `mh:${m.id}` });
}

function moduleMenu(ctx: Ctx, m: Module, i: number, count: number, btn: HTMLElement): void {
  openMenu(btn, [
    { label: 'Bearbeiten…', onSelect: () => editModule(ctx, m) },
    { label: 'Als Vorlage speichern…', onSelect: async () => {
      const name = await promptDialog({ title: 'Als Vorlage speichern', label: 'Name der Vorlage', value: m.kuerzel });
      if (name) { ctx.store.commit((s) => { s.templates.push(saveTemplate(m, name)); }); toast(`Vorlage „${name}“ gespeichert`); }
    } },
    'sep',
    { label: 'Nach oben', disabled: i === 0, onSelect: () => moveModule(ctx, m, -1) },
    { label: 'Nach unten', disabled: i === count - 1, onSelect: () => moveModule(ctx, m, 1) },
    'sep',
    { label: 'Archivieren', onSelect: () => { ctx.updateModule(m.id, (mm) => { mm.archived = true; }, { undoable: true }); toast(`${m.kuerzel} archiviert`, { undo: () => ctx.store.undo() }); } },
    { label: 'Löschen', danger: true, onSelect: () => deleteModule(ctx, m) },
  ], `Aktionen für ${m.kuerzel}`);
}

function deleteModule(ctx: Ctx, m: Module): void {
  ctx.update((sem) => { sem.modules = sem.modules.filter((x) => x.id !== m.id); }, { undoable: true });
  toast(`${m.kuerzel} gelöscht`, { undo: () => ctx.store.undo() });
}

function side(ctx: Ctx, m: Module): HTMLElement {
  const weeks = ctx.sem.weeks;
  const v = computeVornote(m, weeks);
  const fin = finalGrade(m, { weeks, rounding: ctx.settings.rounding });
  const comp = moduleCompletion(m, weeks);
  const needsWeight = m.vornote.kind !== 'none' && fin.weight == null;
  return h('aside', { class: 'module-side' },
    h('div', { class: 'side-grade' },
      h('span', { class: 'k' }, 'Vornote'),
      h('strong', { class: 'v num' }, fmt(v)),
      badge(v, ctx.settings.thresholds),
      h('small', { class: 'muted' }, ruleText(m))),
    h('div', { class: 'side-ring' }, ring(comp.rate, { label: `${m.kuerzel}: ${pct(comp.rate)} erledigt` }), h('small', { class: 'muted' }, 'erledigt')),
    fin.value != null
      ? h('div', { class: 'side-final' }, h('span', { class: 'k' }, 'Endnote'), h('strong', { class: 'num' }, fmt(fin.value)), badge(fin.value, ctx.settings.thresholds))
      : needsWeight && h('small', { class: 'missing' }, 'Gewichtung fehlt noch'));
}

function moduleCard(ctx: Ctx, m: Module, i: number, count: number): HTMLElement {
  const v = computeVornote(m, ctx.sem.weeks);
  const handle = h('button', {
    type: 'button', class: 'btn-icon handle', draggable: 'true', 'data-fkey': `mh:${m.id}`,
    'aria-label': `${m.kuerzel} verschieben: Pfeiltaste hoch oder runter`,
    onKeydown: (e) => {
      if (e.key === 'ArrowUp' && i > 0) { e.preventDefault(); moveModule(ctx, m, -1); }
      if (e.key === 'ArrowDown' && i < count - 1) { e.preventDefault(); moveModule(ctx, m, 1); }
    },
  }, icons.grip());
  const card = h('article', { class: m.collapsed ? 'card module is-collapsed' : 'card module', 'data-mid': m.id, style: { '--mod': m.color }, 'aria-labelledby': `mt-${m.id}` },
    h('header', { class: 'module-head' },
      handle,
      h('button', { type: 'button', class: 'collapse', 'aria-expanded': String(!m.collapsed), 'data-fkey': `mc:${m.id}`, onClick: () => ctx.updateModule(m.id, (mm) => { mm.collapsed = !mm.collapsed; }, { focus: `mc:${m.id}` }) },
        icons.chevron(),
        h('span', { class: 'mod-dot', 'aria-hidden': 'true' }),
        h('h3', { id: `mt-${m.id}` }, m.kuerzel),
        m.name && h('span', { class: 'mod-name' }, m.name)),
      h('div', { class: 'chips' },
        m.ects ? h('span', { class: 'chip-static' }, `${m.ects} ECTS`) : h('span', { class: 'chip-static missing' }, 'ECTS fehlt noch'),
        m.pruefung.gewichtVornote != null && h('span', { class: 'chip-static' }, `Vornote ${Math.round(m.pruefung.gewichtVornote * 100)} / Prüfung ${Math.round((1 - m.pruefung.gewichtVornote) * 100)}`),
        m.collapsed && h('span', { class: 'chip-static num' }, `Vornote ${fmt(v)}`)),
      h('div', { class: 'head-actions' },
        h('button', { type: 'button', class: 'btn-icon', 'data-fkey': `me:${m.id}`, 'aria-label': `${m.kuerzel} bearbeiten`, title: 'Bearbeiten', onClick: () => editModule(ctx, m) }, icons.gear()),
        h('button', { type: 'button', class: 'btn-icon', 'aria-haspopup': 'menu', 'aria-label': `Weitere Aktionen für ${m.kuerzel}`, onClick: (e) => moduleMenu(ctx, m, i, count, e.currentTarget) }, icons.dots()))),
    !m.collapsed && h('div', { class: 'module-body' }, h('div', { class: 'module-main' }, grid(ctx, m), addRowArea(ctx, m)), side(ctx, m)));

  handle.addEventListener('dragstart', (e) => {
    ui.drag = { type: 'module', mid: m.id };
    e.dataTransfer!.effectAllowed = 'move';
    e.dataTransfer!.setData('text/plain', m.kuerzel);
    e.dataTransfer!.setDragImage(card, 24, 24);
    card.classList.add('dragging');
  });
  handle.addEventListener('dragend', () => { ui.drag = null; card.classList.remove('dragging'); clearDrop(); });
  card.addEventListener('dragover', (e) => {
    if (ui.drag?.type !== 'module' || ui.drag.mid === m.id) return;
    e.preventDefault();
    clearDrop();
    card.classList.add(`drop-${dropSide(e, card)}`);
  });
  card.addEventListener('drop', (e) => {
    if (ui.drag?.type !== 'module') return;
    e.preventDefault();
    const side2 = dropSide(e, card);
    const { mid } = ui.drag;
    ctx.update((sem) => {
      const from = sem.modules.findIndex((x) => x.id === mid);
      let to = sem.modules.findIndex((x) => x.id === m.id) + (side2 === 'after' ? 1 : 0);
      if (from < to) to--;
      reorder(sem.modules, from, to);
    });
  });
  return card;
}

export async function addModule(ctx: Ctx): Promise<void> {
  const m = await moduleDialog({ module: null, weeks: ctx.sem.weeks, templates: ctx.state.templates, nextColor: PALETTE[ctx.sem.modules.length % PALETTE.length] });
  if (!m) return;
  ui.addOpen.add(m.id);
  ctx.update((sem) => { sem.modules.push(m); }, { focus: m.rows.length ? `mc:${m.id}` : `ai:${m.id}` });
  toast(`${m.kuerzel} angelegt`);
}

export function renderOverview(ctx: Ctx): HTMLElement {
  const mods = ctx.sem.modules.filter((m) => !m.archived);
  const archived = ctx.sem.modules.filter((m) => m.archived);
  return h('div', { class: 'view view-overview' },
    summary(ctx, mods),
    h('div', { class: 'section-head' },
      h('h2', null, 'Module'),
      h('button', { type: 'button', class: 'btn btn-primary', 'data-fkey': 'add-module', onClick: () => addModule(ctx) }, icons.plus(), 'Modul')),
    mods.length
      ? h('div', { class: 'modules' }, mods.map((m, i) => moduleCard(ctx, m, i, mods.length)))
      : h('div', { class: 'card empty-state' }, h('p', null, 'Noch keine Module in diesem Semester.'), h('button', { type: 'button', class: 'btn btn-primary', onClick: () => addModule(ctx) }, 'Erstes Modul anlegen')),
    archived.length > 0 && h('details', { class: 'archived' },
      h('summary', null, `Archiviert (${archived.length})`),
      h('ul', null, archived.map((m) => h('li', { style: { '--mod': m.color } },
        h('span', { class: 'mod-dot', 'aria-hidden': 'true' }), h('strong', null, m.kuerzel), m.name && h('span', { class: 'muted' }, m.name),
        h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn btn-ghost', onClick: () => ctx.updateModule(m.id, (mm) => { mm.archived = false; }) }, 'Wiederherstellen'),
        h('button', { type: 'button', class: 'btn btn-ghost danger', onClick: () => deleteModule(ctx, m) }, 'Löschen'))))),
    h('datalist', { id: 'quick-labels' }, QUICK_LABELS.map((l) => h('option', { value: l }))),
    h('p', { class: 'kbd-hint muted' }, 'Tastatur: Pfeiltasten bewegen, Leertaste schaltet ✓/✗, Ziffern tippen eine Note, Entf leert die Zelle.'));
}
