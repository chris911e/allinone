// App bootstrap: store, sync, routing, header, theme, focus-preserving re-render.
import { createStore, activeSemester } from './store.ts';
import { freshState } from './seed.ts';
import { weekOf } from './model.ts';
import { h, icons } from './ui/dom.ts';
import { choiceDialog, closeMenu } from './ui/dialogs.ts';
import { createSync, STATUS_TEXT } from './sync.ts';
import type { SyncStatus } from './sync.ts';
import { invalidateUndo } from './ui/toast.ts';
import { renderOverview } from './ui/overview.ts';
import { renderStats } from './ui/stats.ts';
import { renderForecast } from './ui/forecast.ts';
import { renderSettings } from './ui/settings.ts';
import { renderConnect } from './ui/connect.ts';
import type { Ctx, RenderOptions, Theme } from './types.ts';

const store = createStore({ seed: freshState });
const sync = createSync({
  store,
  storage: localStorage,
  fetch: (...args) => fetch(...args),
  resolveConflict: ({ serverVersion, neverSynced }) => choiceDialog({
    title: 'Sync-Konflikt',
    text: [
      neverSynced
        ? 'Auf dem Server gibt es schon Daten, die dieses Gerät noch nie gesehen hat.'
        : 'Ein anderes Gerät hat inzwischen gespeichert, und hier gibt es ungesendete Änderungen.',
      `Welche Daten sollen gelten? Serverdaten: lokale Daten werden vorher als Backup in diesem Browser gesichert. Meine Daten: der Server behält Version ${serverVersion} in seinem Verlauf.`,
    ],
    choices: [{ value: 'local', label: 'Meine Daten hochladen' }, { value: 'server', label: 'Serverdaten übernehmen' }],
  }),
  onStatus: (status, detail) => showSyncStatus(status, detail),
});

/** Status changes update the indicator in place; a full re-render would steal focus mid-typing. */
function showSyncStatus(status: SyncStatus, detail: string): void {
  const label = `${STATUS_TEXT[status]}${detail && status !== 'synced' ? ` (${detail})` : ''}`;
  for (const el of document.querySelectorAll<HTMLElement>('[data-sync-status]')) {
    el.dataset.syncStatus = status;
    if (el.matches('button')) { el.title = label; el.setAttribute('aria-label', `${label}. Jetzt synchronisieren`); } else el.textContent = label;
  }
}
const ROUTES: Record<string, [string, (ctx: Ctx) => Node]> = {
  '': ['Übersicht', renderOverview],
  stats: ['Statistik', renderStats],
  prognose: ['Prognose', renderForecast],
  settings: ['Einstellungen', renderSettings],
};
const route = (): string => (location.hash.replace(/^#\/?/, '') in ROUTES ? location.hash.replace(/^#\/?/, '') : '');

const darkQuery = matchMedia('(prefers-color-scheme: dark)');
const isDark = (theme: Theme) => theme === 'dark' || (theme === 'system' && darkQuery.matches);

function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', isDark(theme) ? '#24201C' : '#FAF7F2');
}

function header(ctx: Ctx): HTMLElement {
  const { state, sem } = ctx;
  const select = h('select', { class: 'sem-select', 'aria-label': 'Semester wählen', 'data-fkey': 'sem-select' },
    state.semesters.filter((s) => !s.archived).map((s) => h('option', { value: s.id, selected: s.id === sem.id }, s.name)),
    state.semesters.some((s) => s.archived) && h('optgroup', { label: 'Archiv' }, state.semesters.filter((s) => s.archived).map((s) => h('option', { value: s.id, selected: s.id === sem.id }, s.name))));
  select.addEventListener('change', () => store.commit((s) => { s.activeSemesterId = select.value; }, { focus: 'sem-select' }));
  const cur = route();
  const dark = isDark(state.settings.theme);
  const syncLabel = STATUS_TEXT[sync.status];
  return h('header', { class: 'app-header' },
    h('div', { class: 'brand' }, h('span', { class: 'brand-mark', 'aria-hidden': 'true' }), h('span', { class: 'brand-name' }, 'Semester'), select),
    h('nav', { class: 'tabs', 'aria-label': 'Ansichten' },
      Object.entries(ROUTES).map(([key, [label]]) => h('a', { href: `#/${key}`, class: 'tab', 'aria-current': key === cur ? 'page' : null, 'data-fkey': `tab-${key}` }, label))),
    h('button', {
      type: 'button', class: 'btn-icon theme-toggle', 'data-fkey': 'theme', 'aria-label': dark ? 'Helles Design' : 'Dunkles Design', title: dark ? 'Helles Design' : 'Dunkles Design',
      onClick: () => store.commit((s) => { s.settings.theme = dark ? 'light' : 'dark'; }, { focus: 'theme' }),
    }, dark ? icons.sun() : icons.moon()),
    h('button', {
      type: 'button', class: 'btn-icon sync-dot', 'data-sync-status': sync.status, 'data-fkey': 'sync-dot', title: syncLabel, 'aria-label': `${syncLabel}. Jetzt synchronisieren`,
      onClick: () => { void sync.syncNow(); },
    }, h('span', { 'aria-hidden': 'true' })));
}

const app = document.getElementById('app')!;
let lastRoute: string | null = null;

function render({ focus }: RenderOptions = {}): void {
  const state = store.get();
  const sem = activeSemester(state);
  applyTheme(state.settings.theme);
  closeMenu();
  // The server is mandatory: without one there is only the connect screen.
  if (!sync.url) {
    document.title = 'Verbinden · Semester-Tracker';
    app.replaceChildren(renderConnect({ sync, state, rerender: (opts) => render(opts) }));
    if (focus) app.querySelector<HTMLElement>(`[data-fkey="${CSS.escape(focus)}"]`)?.focus();
    lastRoute = null;
    return;
  }
  const focusKey = focus ?? document.activeElement?.closest?.<HTMLElement>('[data-fkey]')?.dataset.fkey;
  const scrollY = window.scrollY;
  const gridScroll = new Map([...app.querySelectorAll('.module[data-mid] .grid-wrap')].map((w) => [w.closest<HTMLElement>('.module')!.dataset.mid, w.scrollLeft]));
  const ctx: Ctx = {
    store, sync, state, sem, settings: state.settings,
    cw: weekOf(sem.startDate, new Date(), sem.weeks),
    rerender: (opts) => render(opts),
    update: (fn, meta) => store.commit((s) => fn(activeSemester(s), s), meta),
    updateModule: (mid, fn, meta) => store.commit((s) => {
      const m = activeSemester(s).modules.find((x) => x.id === mid);
      return m ? fn(m, s) : undefined;
    }, meta),
  };
  const r = route();
  const [title, view] = ROUTES[r];
  document.title = `${title} · ${sem.name} · Semester-Tracker`;
  app.replaceChildren(header(ctx), h('main', { id: 'main', tabindex: '-1' }, view(ctx)));
  // Narrow screens: keep each grid's horizontal scroll, or start at the current week.
  for (const w of app.querySelectorAll('.module[data-mid] .grid-wrap')) {
    if (w.scrollWidth <= w.clientWidth) continue;
    const prev = gridScroll.get(w.closest<HTMLElement>('.module')!.dataset.mid);
    const cur = w.querySelector<HTMLElement>('thead th.is-current');
    w.scrollLeft = prev ?? (cur ? cur.offsetLeft - w.clientWidth / 2 : 0);
  }
  if (lastRoute === r) window.scrollTo(0, scrollY);
  else if (lastRoute !== null) { window.scrollTo(0, 0); document.getElementById('main')!.focus({ preventScroll: true }); }
  lastRoute = r;
  if (focusKey) app.querySelector<HTMLElement>(`[data-fkey="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
}

store.subscribe((_, meta) => {
  if (!meta?.undoable) invalidateUndo();
  sync.onCommit(meta);
  render(meta);
});
window.addEventListener('hashchange', () => { if (sync.url) render(); });
darkQuery.addEventListener('change', () => { if (sync.url) render(); else applyTheme(store.get().settings.theme); });
// The current week can change while the app stays open.
document.addEventListener('visibilitychange', () => { if (!document.hidden && sync.url) render(); }); // not on the connect screen: it would clear the form
render();
void sync.start();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Service Worker nicht registriert', e));
}
