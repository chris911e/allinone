// Settings & data view.
import { h } from './dom.ts';
import { toast } from './toast.ts';
import { confirmDialog, promptDialog } from './dialogs.ts';
import { createSemester } from '../model.ts';
import { activeSemester } from '../store.ts';
import { duplicateSemester } from '../ops.ts';
import { download, exportJSON, importJSON, readXlsx, toCSV } from '../io.ts';
import { freshState } from '../seed.ts';
import { STATUS_TEXT } from '../sync.ts';
import type { Ctx, Rounding, Semester, Settings, Theme } from '../types.ts';

const field = (label: string, input: Node, hint?: string) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input, hint && h('small', { class: 'field-hint' }, hint));
const slug = (s: string) => s.replace(/[^\w-]+/g, '_');

function fileButton(label: string, accept: string, onFile: (file: File) => void): HTMLElement {
  const input = h('input', { type: 'file', accept, class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true' });
  input.addEventListener('change', () => { const f = input.files?.[0]; if (f) onFile(f); input.value = ''; });
  return h('span', null, input, h('button', { type: 'button', class: 'btn', onClick: () => input.click() }, label));
}

export function renderSettings(ctx: Ctx): HTMLElement {
  const { store, state, sem, settings } = ctx;
  const setSem = (fn: (sem: Semester) => void) => ctx.update(fn);
  const setSettings = (fn: (settings: Settings) => void, focus?: string) => store.commit((s) => fn(s.settings), { focus });

  const name = h('input', { type: 'text', value: sem.name, 'data-fkey': 'set-name', maxlength: 40 });
  name.addEventListener('change', () => name.value.trim() && setSem((s) => { s.name = name.value.trim(); }));
  const start = h('input', { type: 'date', value: sem.startDate, 'data-fkey': 'set-start' });
  start.addEventListener('change', () => /^\d{4}-\d{2}-\d{2}$/.test(start.value) && setSem((s) => { s.startDate = start.value; }));
  const weeks = h('input', { type: 'number', min: 1, max: 30, value: sem.weeks, 'data-fkey': 'set-weeks' });
  weeks.addEventListener('change', () => {
    const n = Math.round(+weeks.value);
    if (n >= 1 && n <= 30) setSem((s) => { s.weeks = n; });
    else { weeks.value = sem.weeks as unknown as string; toast('Wochen zwischen 1 und 30'); }
  });
  const archived = h('input', { type: 'checkbox', checked: sem.archived, 'data-fkey': 'set-arch' });
  archived.addEventListener('change', () => setSem((s) => { s.archived = archived.checked; }));

  const select = <V extends string>(key: string, options: [V, string][], value: V, onChange: (v: V) => void) => {
    const el = h('select', { 'data-fkey': key }, options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
    el.addEventListener('change', () => onChange(el.value as V));
    return el;
  };
  const threshold = (key: 'good' | 'ok', label: string) => {
    const el = h('input', { type: 'text', inputmode: 'decimal', value: settings.thresholds[key], 'data-fkey': `th-${key}` });
    el.addEventListener('change', () => {
      const n = Number(el.value.replace(',', '.'));
      if (n >= 1 && n <= 6) setSettings((s) => { s.thresholds[key] = n; }, `th-${key}`);
      else { el.value = settings.thresholds[key] as unknown as string; toast('Schwelle zwischen 1 und 6'); }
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

  const resetAll = async () => {
    const ok = await confirmDialog({
      title: 'Alles löschen?',
      text: `Alle Semester, Module, Einträge und Vorlagen werden gelöscht${ctx.sync.url ? ', auch auf dem Server (er behält ältere Stände im Verlauf)' : ''}. Tipp: vorher „Export JSON“ als Backup.`,
      confirmLabel: 'Alles löschen',
      danger: true,
    });
    if (!ok) return;
    store.replace(freshState());
    toast('Alles gelöscht, frischer Start', { undo: () => store.undo() });
  };

  const importJsonFile = async (file: File) => {
    try {
      const next = importJSON(await file.text());
      store.replace(next);
      toast('Daten importiert', { undo: () => store.undo() });
    } catch (e) { toast('Import fehlgeschlagen', { hint: (e as Error).message }); }
  };
  const importExcel = async (file: File) => {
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
      toast('Excel-Import fehlgeschlagen', { hint: (e as Error).message.includes('fetch') || (e as Error).message.includes('import') ? 'SheetJS konnte nicht geladen werden (offline?).' : (e as Error).message });
    }
  };

  const syncCard = () => {
    const { sync } = ctx;
    if (sync.url) {
      return h('section', { class: 'card' }, h('h2', null, 'Server-Sync'),
        h('p', { class: 'small' }, 'Verbunden mit ', h('strong', null, sync.url), ' · ', h('span', { 'data-sync-status': sync.status }, STATUS_TEXT[sync.status])),
        h('p', { class: 'muted small' }, 'Änderungen werden automatisch übertragen. Offline wird lokal weitergespeichert und später synchronisiert.'),
        h('div', { class: 'btn-row' },
          h('button', { type: 'button', class: 'btn btn-primary', 'data-fkey': 'sync-now', onClick: () => { void sync.syncNow(); } }, 'Jetzt synchronisieren'),
          h('button', { type: 'button', class: 'btn btn-ghost danger', 'data-fkey': 'sync-off', onClick: () => { sync.disconnect(); toast('Sync getrennt', { hint: 'Die Daten bleiben in diesem Browser.' }); ctx.rerender({ focus: 'sync-url' }); } }, 'Trennen')));
    }
    const url = h('input', { type: 'url', placeholder: 'https://tracker.example.ch', 'data-fkey': 'sync-url', autocomplete: 'off', spellcheck: 'false' });
    const token = h('input', { type: 'password', 'data-fkey': 'sync-token', autocomplete: 'off' });
    const submit = h('button', { type: 'submit', class: 'btn btn-primary', 'data-fkey': 'sync-connect' }, 'Verbinden');
    const form = h('form', { class: 'field-grid' },
      field('Server-URL', url, 'https://, oder http://localhost zum Testen'),
      field('Token', token, 'API_TOKEN aus der .env des Servers'),
      h('div', { class: 'btn-row sync-submit' }, submit));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      submit.disabled = true;
      try {
        await sync.connect(url.value, token.value);
        toast('Mit Server verbunden');
        ctx.rerender({ focus: 'sync-now' });
      } catch (err) {
        toast('Verbinden fehlgeschlagen', { hint: (err as Error).message });
        submit.disabled = false;
      }
    });
    return h('section', { class: 'card' }, h('h2', null, 'Server-Sync'),
      h('p', { class: 'muted small' }, 'Optional: Daten über einen eigenen Server (Ordner server/) zwischen Geräten synchronisieren. Ohne Server funktioniert alles wie bisher.'),
      form);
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
        field('Theme', select('set-theme', [['system', 'Wie System'], ['light', 'Hell'], ['dark', 'Dunkel']] as [Theme, string][], settings.theme, (v) => setSettings((s) => { s.theme = v; }, 'set-theme'))),
        field('Rundung Endnote', select('set-round', [['none', 'Keine'], ['0.1', 'Auf 0.1'], ['0.5', 'Auf 0.5']] as [Rounding, string][], settings.rounding, (v) => setSettings((s) => { s.rounding = v; }, 'set-round')), 'Vornoten werden immer auf 2 Stellen gerundet.'),
        threshold('good', 'Ampel grün ab'),
        threshold('ok', 'Ampel gelb ab'))),

    syncCard(),

    h('section', { class: 'card' }, h('h2', null, 'Daten'),
      h('p', { class: 'muted small' }, ctx.sync.url ? 'Die Daten liegen auf dem Server und als Offline-Kopie in diesem Browser.' : 'Alles bleibt lokal in diesem Browser (localStorage). Exportiere ab und zu ein Backup.'),
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn btn-primary', onClick: () => download(`semester-tracker-${new Date().toISOString().slice(0, 10)}.json`, exportJSON(state)) }, 'Export JSON'),
        fileButton('Import JSON', 'application/json,.json', importJsonFile),
        h('button', { type: 'button', class: 'btn', onClick: () => download(`${slug(sem.name)}.csv`, toCSV(sem), 'text/csv;charset=utf-8') }, 'Export CSV'),
        fileButton('Excel-Tracker importieren', '.xlsx,.xls', importExcel)),
      h('p', { class: 'muted small' }, 'Excel-Layout: Modulname in Spalte B, darunter seine Zeilen; W1–W14 in C–P, Vornote in Q. Zahlen werden als Noten erkannt, WAHR/FALSCH als ✓/✗.'),
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn btn-ghost danger', 'data-fkey': 'reset-all', onClick: resetAll }, 'Alles löschen und neu anfangen'))),

    h('section', { class: 'card' }, h('h2', null, 'Vorlagen'),
      state.templates.length
        ? h('ul', { class: 'tpl-list' }, state.templates.map((t) => h('li', null,
          h('strong', null, t.name),
          h('span', { class: 'muted small' }, t.rows.map((r) => r.label).join(' · ') || 'keine Zeilen'),
          h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn btn-ghost danger', onClick: () => { store.commit((s) => { s.templates = s.templates.filter((x) => x.id !== t.id); }, { undoable: true }); toast(`Vorlage „${t.name}“ gelöscht`, { undo: () => store.undo() }); } }, 'Löschen'))))
        : h('p', { class: 'muted small' }, 'Noch keine Vorlagen. Im ⋯-Menü einer Modulkarte: „Als Vorlage speichern“.')));
}
