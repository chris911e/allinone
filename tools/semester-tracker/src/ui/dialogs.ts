// Menus and modal dialogs (native <dialog>: focus trap and Escape for free).
import { h, $$ } from './dom.ts';
import { PALETTE, createModule, fmt, weekList } from '../model.ts';
import { computeVornote, parseGrade } from '../grades.ts';
import { moduleFromTemplate } from '../ops.ts';
import type { Module, Row, RuleKind, Template, VornoteRule, WeightedPart } from '../types.ts';

export type MenuItem = { label: string; onSelect: () => void; danger?: boolean; disabled?: boolean } | 'sep';
/** What the module editor returns when editing (the caller assigns it onto the module). */
export type ModuleEdit = Pick<Module, 'kuerzel' | 'name' | 'ects' | 'color' | 'pruefung' | 'vornote'>;

/* ---------- popover menu ---------- */

let openMenuEl: HTMLElement | null = null;

export function closeMenu(): void {
  openMenuEl?.remove();
  openMenuEl = null;
}

/** items: [{ label, onSelect, danger?, disabled? } | 'sep'] */
export function openMenu(anchor: HTMLElement, items: MenuItem[], label = 'Aktionen'): void {
  closeMenu();
  const buttons: HTMLButtonElement[] = [];
  const menu = h('div', { class: 'menu', role: 'menu', 'aria-label': label },
    items.map((it) => {
      if (it === 'sep') return h('hr', { role: 'separator' });
      const b = h('button', {
        type: 'button', role: 'menuitem', tabindex: '-1', class: it.danger ? 'danger' : null, disabled: it.disabled,
        onClick: () => { closeMenu(); anchor.focus(); it.onSelect(); },
      }, it.label);
      buttons.push(b);
      return b;
    }));
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  menu.style.left = `${Math.max(8, Math.min(window.innerWidth - mw - 8, r.right - mw))}px`;
  menu.style.top = `${r.bottom + mh + 8 > window.innerHeight ? Math.max(8, r.top - mh - 4) : r.bottom + 4}px`;
  openMenuEl = menu;
  const enabled = () => buttons.filter((b) => !b.disabled);
  enabled()[0]?.focus();
  menu.addEventListener('keydown', (e) => {
    const list = enabled();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length].focus(); }
    else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeMenu(); anchor.focus(); }
  });
  setTimeout(() => document.addEventListener('pointerdown', function off(e: PointerEvent) {
    if (!menu.contains(e.target as Node)) { closeMenu(); document.removeEventListener('pointerdown', off); }
  }), 0);
}

/* ---------- generic modal ---------- */

let dlgCount = 0;

function modal<T>(title: string, body: Node, { submitLabel = 'Speichern', danger = false, onSubmit, wide = false }: { submitLabel?: string; danger?: boolean; onSubmit?: () => T | false; wide?: boolean } = {}): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    const id = `dlg-${++dlgCount}`;
    let result: T | null = null;
    const form = h('form', { method: 'dialog', novalidate: true },
      h('h2', { id }, title),
      h('div', { class: 'dialog-body' }, body),
      h('div', { class: 'dialog-actions' },
        h('button', { type: 'button', class: 'btn btn-ghost', onClick: () => dlg.close() }, 'Abbrechen'),
        h('button', { type: 'submit', class: danger ? 'btn btn-danger' : 'btn btn-primary' }, submitLabel)));
    const dlg = h('dialog', { class: wide ? 'dialog wide' : 'dialog', 'aria-labelledby': id }, form);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const r = onSubmit ? onSubmit() : true;
      if (r === false) return; // keep open on validation error
      result = r as T;
      dlg.close();
    });
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
    document.body.append(dlg);
    dlg.showModal();
  });
}

const field = (label: string, input: Node, hint?: string) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input, hint && h('small', { class: 'field-hint' }, hint));

function invalid(input: HTMLInputElement | HTMLSelectElement, msg: string): false {
  input.setAttribute('aria-invalid', 'true');
  input.setCustomValidity(msg);
  input.reportValidity();
  input.focus();
  input.addEventListener('input', () => { input.removeAttribute('aria-invalid'); input.setCustomValidity(''); }, { once: true });
  return false;
}

export const confirmDialog = ({ title, text, confirmLabel = 'OK', danger = false }: { title: string; text: string; confirmLabel?: string; danger?: boolean }): Promise<boolean> =>
  modal(title, h('p', null, text), { submitLabel: confirmLabel, danger }).then((r) => r === true);

export function promptDialog({ title, label, value = '' }: { title: string; label: string; value?: string }): Promise<string | null> {
  const input = h('input', { type: 'text', value, required: true, autocomplete: 'off' });
  setTimeout(() => input.select(), 0);
  return modal(title, field(label, input), {
    onSubmit: () => (input.value.trim() ? input.value.trim() : invalid(input, 'Bitte einen Namen eingeben')),
  });
}

/**
 * Dialog with one button per choice. Resolves with the chosen value, or null when dismissed (Escape),
 * so dismissing never picks a destructive option.
 */
export function choiceDialog<V extends string>({ title, text, choices }: { title: string; text: string[]; choices: { value: V; label: string; danger?: boolean }[] }): Promise<V | null> {
  return new Promise((resolve) => {
    const id = `dlg-${++dlgCount}`;
    let result: V | null = null;
    const form = h('form', { method: 'dialog' },
      h('h2', { id }, title),
      h('div', { class: 'dialog-body' }, text.map((t) => h('p', null, t))),
      h('div', { class: 'dialog-actions' },
        h('button', { type: 'button', class: 'btn btn-ghost', onClick: () => dlg.close() }, 'Später entscheiden'),
        choices.map((c) => h('button', { type: 'button', class: c.danger ? 'btn btn-danger' : 'btn', onClick: () => { result = c.value; dlg.close(); } }, c.label))));
    form.addEventListener('submit', (e) => e.preventDefault()); // Enter must not pick a choice
    const dlg = h('dialog', { class: 'dialog wide', 'aria-labelledby': id }, form);
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
    document.body.append(dlg);
    dlg.showModal();
  });
}

/* ---------- active weeks ---------- */

export function activeWeeksDialog(row: Row, weeks: number): Promise<number[] | null> {
  const all = weekList(weeks);
  const boxes = all.map((w) => h('input', { type: 'checkbox', value: w, checked: !row.activeWeeks?.length || row.activeWeeks.includes(w), 'aria-label': `Woche ${w}` }));
  const set = (fn: (week: number) => boolean) => boxes.forEach((b, i) => { b.checked = fn(i + 1); });
  const body = h('div', null,
    h('p', { class: 'muted' }, `In welchen Wochen findet „${row.label}“ statt? Andere Wochen gelten als nicht relevant und zählen nicht in die Statistik.`),
    h('div', { class: 'week-picks' }, all.map((w, i) => h('label', { class: 'week-pick' }, boxes[i], h('span', null, `W${w}`)))),
    h('div', { class: 'chip-row' },
      h('button', { type: 'button', class: 'chip', onClick: () => set(() => true) }, 'Alle'),
      h('button', { type: 'button', class: 'chip', onClick: () => set((w) => w % 2 === 0) }, 'Gerade'),
      h('button', { type: 'button', class: 'chip', onClick: () => set((w) => w % 2 === 1) }, 'Ungerade'),
      h('button', { type: 'button', class: 'chip', onClick: () => set(() => false) }, 'Keine')));
  return modal('Aktive Wochen', body, {
    onSubmit: () => {
      const picked = boxes.filter((b) => b.checked).map((b) => +b.value);
      return picked.length === all.length ? [] : picked.length ? picked : invalid(boxes[0], 'Mindestens eine Woche wählen');
    },
  });
}

/* ---------- module editor ---------- */

const RULES: [RuleKind, string][] = [
  ['none', 'Keine Vornote'],
  ['average', 'Durchschnitt einer Noten-Zeile'],
  ['bonus', 'Bonus-Formel (Ø + Bonus) / Teiler'],
  ['weighted', 'Gewichtet über mehrere Zeilen'],
  ['manual', 'Manuell eintragen'],
];

const numOrNull = (v: unknown): number | null => {
  const s = String(v ?? '').trim().replace(',', '.');
  return s === '' ? null : Number(s);
};

/**
 * Create (module = null) or edit a module. Resolves with the saved module fields or null.
 * The caller commits the result.
 */
export function moduleDialog(opts: { module: null; weeks: number; templates?: Template[]; nextColor?: string }): Promise<Module | null>;
export function moduleDialog(opts: { module: Module; weeks: number }): Promise<ModuleEdit | null>;
export function moduleDialog({ module, weeks, templates = [], nextColor = PALETTE[0] }: { module: Module | null; weeks: number; templates?: Template[]; nextColor?: string }): Promise<Module | ModuleEdit | null> {
  const isNew = !module;
  const draft: Module = isNew ? createModule({ kuerzel: '', color: nextColor }) : structuredClone(module!);
  const gradeRows = draft.rows.filter((r) => r.type === 'grade');

  const kuerzel = h('input', { type: 'text', value: draft.kuerzel, required: true, maxlength: 12, autocomplete: 'off', placeholder: 'z. B. GED' });
  const name = h('input', { type: 'text', value: draft.name || '', autocomplete: 'off', placeholder: 'optional' });
  const ects = h('input', { type: 'text', inputmode: 'decimal', value: draft.ects ?? '', placeholder: 'fehlt noch' });
  const weight = h('input', { type: 'text', inputmode: 'decimal', value: draft.pruefung?.gewichtVornote == null ? '' : Math.round(draft.pruefung.gewichtVornote * 100), placeholder: 'fehlt noch' });
  const exam = h('input', { type: 'text', inputmode: 'decimal', value: draft.pruefung?.note ?? '', placeholder: 'noch keine' });
  const weightHint = h('small', { class: 'field-hint' });
  const updWeightHint = () => {
    const w = numOrNull(weight.value);
    weightHint.textContent = w != null && w >= 0 && w <= 100 ? `Vornote ${w} % / Prüfung ${100 - w} %` : 'Anteil der Vornote an der Endnote, z. B. 30';
  };
  weight.addEventListener('input', updWeightHint);
  updWeightHint();

  let color = draft.color;
  const swatches = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': 'Farbe' },
    PALETTE.map((c) => h('button', {
      type: 'button', class: 'swatch', role: 'radio', 'aria-checked': String(c === color), 'aria-label': `Farbe ${c}`, style: { '--c': c },
      onClick: (e) => { color = c; $$('.swatch', swatches).forEach((b) => b.setAttribute('aria-checked', String(b === e.currentTarget))); },
    })));

  let tplSelect: HTMLSelectElement | null = null;
  if (isNew) {
    tplSelect = h('select', null, h('option', { value: '' }, 'Leer starten'), templates.map((t) => h('option', { value: t.id }, `Vorlage: ${t.name}`)));
  }

  // Vornote rule
  const kind = h('select', { 'aria-label': 'Vornote-Regel' }, RULES.map(([k, l]) => h('option', { value: k, selected: draft.vornote.kind === k, disabled: !gradeRows.length && ['average', 'bonus', 'weighted'].includes(k) }, l)));
  const ruleArea = h('div', { class: 'rule-area' });
  const preview = h('output', { class: 'preview', 'aria-live': 'polite' });
  const ruleInputs: { value?: HTMLInputElement; row?: HTMLSelectElement; bonus?: HTMLInputElement; divisor?: HTMLInputElement; weights?: HTMLInputElement[] } = {};

  const readRule = (): VornoteRule => {
    const k = kind.value as RuleKind;
    if (k === 'manual') return { kind: k, value: parseGrade(ruleInputs.value?.value) || null };
    if (k === 'average') return { kind: k, rowId: ruleInputs.row?.value! };
    if (k === 'bonus') return { kind: k, rowId: ruleInputs.row?.value!, bonus: numOrNull(ruleInputs.bonus?.value) ?? 0, divisor: numOrNull(ruleInputs.divisor?.value) || 1 };
    if (k === 'weighted') return { kind: k, parts: (ruleInputs.weights || []).map((inp) => ({ rowId: inp.dataset.row, weight: numOrNull(inp.value) })).filter((p) => p.weight! > 0) as WeightedPart[] };
    return { kind: 'none' };
  };
  const updPreview = () => {
    const v = computeVornote({ ...draft, vornote: readRule() }, weeks);
    preview.textContent = kind.value === 'none' ? 'Ohne Vornote zählt nur die Prüfung.' : `Vorschau Vornote: ${fmt(v)}`;
  };
  const rowSelect = (sel: string | undefined) => h('select', { onChange: updPreview }, gradeRows.map((r) => h('option', { value: r.id, selected: r.id === sel }, r.label)));
  const renderRule = () => {
    ruleArea.replaceChildren();
    for (const k of Object.keys(ruleInputs)) delete ruleInputs[k as keyof typeof ruleInputs];
    const r = draft.vornote;
    if (kind.value === 'average') {
      ruleInputs.row = rowSelect(r.rowId);
      ruleArea.append(field('Noten-Zeile', ruleInputs.row));
    } else if (kind.value === 'bonus') {
      ruleInputs.row = rowSelect(r.rowId);
      ruleInputs.bonus = h('input', { type: 'text', inputmode: 'decimal', value: r.bonus ?? 6, onInput: updPreview });
      ruleInputs.divisor = h('input', { type: 'text', inputmode: 'decimal', value: r.divisor ?? 2, onInput: updPreview });
      ruleArea.append(field('Noten-Zeile', ruleInputs.row), h('div', { class: 'field-pair' }, field('Bonus', ruleInputs.bonus), field('Teiler', ruleInputs.divisor)));
    } else if (kind.value === 'weighted') {
      ruleInputs.weights = gradeRows.map((row) => h('input', {
        type: 'text', inputmode: 'decimal', 'data-row': row.id, onInput: updPreview, placeholder: '0',
        value: r.parts?.find((p) => p.rowId === row.id)?.weight ?? (r.kind === 'weighted' ? '' : 1),
      }));
      ruleArea.append(h('div', { class: 'field-grid' }, gradeRows.map((row, i) => field(`Gewicht ${row.label}`, ruleInputs.weights![i]))));
    } else if (kind.value === 'manual') {
      ruleInputs.value = h('input', { type: 'text', inputmode: 'decimal', value: r.value ?? '', onInput: updPreview, placeholder: 'z. B. 5.5' });
      ruleArea.append(field('Vornote', ruleInputs.value));
    }
    if (!gradeRows.length && kind.value === 'none') ruleArea.append(h('small', { class: 'field-hint' }, 'Für Durchschnitt, Bonus oder Gewichtung braucht das Modul eine Zeile vom Typ Note.'));
    updPreview();
  };
  kind.addEventListener('change', renderRule);
  renderRule();

  const body = h('div', { class: 'module-form' },
    h('div', { class: 'field-pair' }, field('Kürzel', kuerzel), field('Name', name)),
    tplSelect && field('Zeilen', tplSelect, templates.length ? 'Eine Vorlage übernimmt Zeilen und Vornote-Regel.' : 'Zeilen fügst du danach direkt in der Karte hinzu.'),
    h('div', { class: 'field-pair' }, field('ECTS', ects), h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Farbe'), swatches)),
    h('fieldset', null, h('legend', null, 'Modulschlussprüfung'),
      h('div', { class: 'field-pair' },
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Anteil Vornote (%)'), weight, weightHint),
        field('Prüfungsnote', exam, 'Sobald bekannt'))),
    !isNew && h('fieldset', null, h('legend', null, 'Vornote'), field('Regel', kind), ruleArea, preview));

  setTimeout(() => kuerzel.focus(), 0);

  return modal(isNew ? 'Neues Modul' : `${draft.kuerzel} bearbeiten`, body, {
    wide: true,
    submitLabel: isNew ? 'Anlegen' : 'Speichern',
    onSubmit: () => {
      if (!kuerzel.value.trim()) return invalid(kuerzel, 'Kürzel fehlt');
      const e = numOrNull(ects.value);
      if (e != null && !(e > 0 && e <= 60)) return invalid(ects, 'ECTS als positive Zahl oder leer');
      const w = numOrNull(weight.value);
      if (w != null && !(w >= 0 && w <= 100)) return invalid(weight, 'Anteil zwischen 0 und 100 oder leer');
      const x = parseGrade(exam.value);
      if (Number.isNaN(x)) return invalid(exam, 'Note zwischen 1 und 6 oder leer');
      const fields = {
        kuerzel: kuerzel.value.trim(), name: name.value.trim(), ects: e, color,
        pruefung: { gewichtVornote: w == null ? null : w / 100, note: x },
      };
      if (isNew) {
        const tpl = templates.find((t) => t.id === tplSelect!.value);
        const m = tpl ? moduleFromTemplate(tpl, fields) : createModule(fields);
        if (tpl && w == null) m.pruefung.gewichtVornote = tpl.gewichtVornote ?? null;
        m.pruefung.note = x;
        return m;
      }
      const rule = readRule();
      if (rule.kind === 'manual' && rule.value == null) return invalid(ruleInputs.value!, 'Note zwischen 1 und 6');
      if (rule.kind === 'weighted' && !rule.parts.length) return invalid(ruleInputs.weights![0], 'Mindestens ein Gewicht > 0');
      return { ...fields, vornote: rule };
    },
  });
}
