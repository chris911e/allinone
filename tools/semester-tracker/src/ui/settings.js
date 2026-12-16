// Settings & data view.
import { h } from './dom.js';
import { toast } from './toast.js';
import { promptDialog } from './dialogs.js';
import { createSemester } from '../model.js';
import { activeSemester } from '../store.js';
import { duplicateSemester } from '../ops.js';
import { download, exportJSON, importJSON, readXlsx, toCSV } from '../io.js';
import { seedState } from '../seed.js';

const field = (label, input, hint) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input, hint && h('small', { class: 'field-hint' }, hint));
const slug = (s) => s.replace(/[^\w-]+/g, '_');

function fileButton(label, accept, onFile) {
  const input = h('input', { type: 'file', accept, class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true' });
  input.addEventListener('change', () => { const f = input.files?.[0]; if (f) onFile(f); input.value = ''; });
  return h('span', null, input, h('button', { type: 'button', class: 'btn', onClick: () => input.click() }, label));
}

export function renderSettings(ctx) {
  const { store, state, sem, settings } = ctx;
  const setSem = (fn) => ctx.update(fn);
  const setSettings = (fn, focus) => store.commit((s) => fn(s.settings), { focus });

  const name = h('input', { type: 'text', value: sem.name, 'data-fkey': 'set-name', maxlength: 40 });
  name.addEventListener('change', () => name.value.trim() && setSem((s) => { s.name = name.value.trim(); }));
  const start = h('input', { type: 'date', value: sem.startDate, 'data-fkey': 'set-start' });
  start.addEventListener('change', () => /^\d{4}-\d{2}-\d{2}$/.test(start.value) && setSem((s) => { s.startDate = start.value; }));
  const weeks = h('input', { type: 'number', min: 1, max: 30, value: sem.weeks, 'data-fkey': 'set-weeks' });
  weeks.addEventListener('change', () => {
    const n = Math.round(+weeks.value);
    if (n >= 1 && n <= 30) setSem((s) => { s.weeks = n; });
    else { weeks.value = sem.weeks; toast('Wochen zwischen 1 und 30'); }
  });
  const archived = h('input', { type: 'checkbox', checked: sem.archived, 'data-fkey': 'set-arch' });
  archived.addEventListener('change', () => setSem((s) => { s.archived = archived.checked; }));

  const select = (key, options, value, onChange) => {
    const el = h('select', { 'data-fkey': key }, options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
    el.addEventListener('change', () => onChange(el.value));
    return el;
  };
  const threshold = (key, label) => {
    const el = h('input', { type: 'text', inputmode: 'decimal', value: settings.thresholds[key], 'data-fkey': `th-${key}` });
    el.addEventListener('change', () => {
      const n = Number(el.value.replace(',', '.'));
      if (n >= 1 && n <= 6) setSettings((s) => { s.thresholds[key] = n; }, `th-${key}`);
      else { el.value = settings.thresholds[key]; toast('Schwelle zwischen 1 und 6'); }
    });
    return field(label, el);
  };

  const newSemester = async () => {
    const n = await promptDialog({ title: 'Neues Semester', label: 'Name', value: 'FS27' });
    if (!n) return;
    store.commit((s) => { const x = createSemester({ name: n }); s.semesters.push(x); s.activeSemesterId = x.id; });
    toast(`Semester ${n} angelegt`);
  };
  const dupSemester = async () => {
    const n = await promptDialog({ title: 'Semester duplizieren (ohne Daten)', label: 'Name des neuen Semesters', value: `${sem.name} Kopie` });
    if (!n) return;
    store.commit((s) => { const x = duplicateSemester(activeSemester(s), n); s.semesters.push(x); s.activeSemesterId = x.id; });
    toast(`${n} angelegt: Module und Zeilen übernommen, ohne Einträge`);
  };
  const deleteSemester = () => {
    store.commit((s) => {
      s.semesters = s.semesters.filter((x) => x.id !== sem.id);
      if (!s.semesters.length) s.semesters.push(createSemester({ name: 'Neues Semester' }));
      s.activeSemesterId = s.semesters[0].id;
    }, { undoable: true });
    toast(`Semester ${sem.name} gelöscht`, { undo: () => store.undo() });
  };

  const importJsonFile = async (file) => {
    try {
      const next = importJSON(await file.text());
      store.replace(next);
      toast('Daten importiert', { undo: () => store.undo() });
    } catch (e) { toast('Import fehlgeschlagen', { hint: e.message }); }
  };
  const importExcel = async (file) => {
    toast('Excel wird gelesen …');
    try {
      const { modules, weeks: xlWeeks } = await readXlsx(file);
      if (!modules.length) throw new Error('Keine Module gefunden (erwartet: Modulname in Spalte B, Wochen in C–P)');
      store.commit((s) => {
        const x = createSemester({ name: file.name.replace(/\.xlsx?$/i, ''), startDate: sem.startDate, weeks: xlWeeks, modules });
        s.semesters.push(x);
        s.activeSemesterId = x.id;
      }, { undoable: true });
      toast(`${modules.length} ${modules.length === 1 ? 'Modul' : 'Module'} importiert`, { undo: () => store.undo(), hint: 'Als neues Semester angelegt. Bitte Vornote-Regeln prüfen.' });
    } catch (e) {
      toast('Excel-Import fehlgeschlagen', { hint: e.message.includes('fetch') || e.message.includes('import') ? 'SheetJS konnte nicht geladen werden (offline?).' : e.message });
    }
  };

  return h('div', { class: 'view view-settings' },
    h('section', { class: 'card' }, h('h2', null, 'Semester'),
      h('div', { class: 'field-grid' },
        field('Name', name),
        field('Semesterstart', start, 'Montag der ersten Woche'),
        field('Anzahl Wochen', weeks),
        h('label', { class: 'field check-field' }, archived, h('span', null, 'Semester archivieren'))),
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn', onClick: newSemester }, 'Neues Semester'),
        h('button', { type: 'button', class: 'btn', onClick: dupSemester }, 'Duplizieren ohne Daten'),
        h('button', { type: 'button', class: 'btn danger', onClick: deleteSemester }, 'Semester löschen'))),

    h('section', { class: 'card' }, h('h2', null, 'Darstellung & Rechnen'),
      h('div', { class: 'field-grid' },
        field('Theme', select('set-theme', [['system', 'Wie System'], ['light', 'Hell'], ['dark', 'Dunkel']], settings.theme, (v) => setSettings((s) => { s.theme = v; }, 'set-theme'))),
        field('Rundung Endnote', select('set-round', [['none', 'Keine'], ['0.1', 'Auf 0.1'], ['0.5', 'Auf 0.5']], settings.rounding, (v) => setSettings((s) => { s.rounding = v; }, 'set-round')), 'Vornoten werden immer auf 2 Stellen gerundet.'),
        threshold('good', 'Ampel grün ab'),
        threshold('ok', 'Ampel gelb ab'))),

    h('section', { class: 'card' }, h('h2', null, 'Daten'),
      h('p', { class: 'muted small' }, 'Alles bleibt lokal in diesem Browser (localStorage). Exportiere ab und zu ein Backup.'),
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn btn-primary', onClick: () => download(`semester-tracker-${new Date().toISOString().slice(0, 10)}.json`, exportJSON(state)) }, 'Export JSON'),
        fileButton('Import JSON', 'application/json,.json', importJsonFile),
        h('button', { type: 'button', class: 'btn', onClick: () => download(`${slug(sem.name)}.csv`, toCSV(sem), 'text/csv;charset=utf-8') }, 'Export CSV'),
        fileButton('Excel-Tracker importieren', '.xlsx,.xls', importExcel)),
      h('p', { class: 'muted small' }, 'Excel-Layout: Modulname in Spalte B, darunter seine Zeilen; W1–W14 in C–P, Vornote in Q. Zahlen werden als Noten erkannt, WAHR/FALSCH als ✓/✗.'),
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn btn-ghost danger', onClick: () => { store.replace(seedState()); toast('Startdaten geladen', { undo: () => store.undo() }); } }, 'Auf Startdaten zurücksetzen'))),

    h('section', { class: 'card' }, h('h2', null, 'Vorlagen'),
      state.templates.length
        ? h('ul', { class: 'tpl-list' }, state.templates.map((t) => h('li', null,
          h('strong', null, t.name),
          h('span', { class: 'muted small' }, t.rows.map((r) => r.label).join(' · ') || 'keine Zeilen'),
          h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn btn-ghost danger', onClick: () => { store.commit((s) => { s.templates = s.templates.filter((x) => x.id !== t.id); }, { undoable: true }); toast(`Vorlage „${t.name}“ gelöscht`, { undo: () => store.undo() }); } }, 'Löschen'))))
        : h('p', { class: 'muted small' }, 'Noch keine Vorlagen. Im ⋯-Menü einer Modulkarte: „Als Vorlage speichern“.')));
}
