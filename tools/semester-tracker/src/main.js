// App bootstrap: store, routing, header, theme, focus-preserving re-render.
import { createStore, activeSemester } from './store.js';
import { seedState } from './seed.js';
import { weekOf } from './model.js';
import { h, icons } from './ui/dom.js';
import { closeMenu } from './ui/dialogs.js';
import { invalidateUndo } from './ui/toast.js';
import { renderOverview } from './ui/overview.js';
import { renderStats } from './ui/stats.js';
import { renderForecast } from './ui/forecast.js';
import { renderSettings } from './ui/settings.js';

const store = createStore({ seed: seedState });
const ROUTES = {
  '': ['Übersicht', renderOverview],
  stats: ['Statistik', renderStats],
  prognose: ['Prognose', renderForecast],
  settings: ['Einstellungen', renderSettings],
};
const route = () => (location.hash.replace(/^#\/?/, '') in ROUTES ? location.hash.replace(/^#\/?/, '') : '');

const darkQuery = matchMedia('(prefers-color-scheme: dark)');
const isDark = (theme) => theme === 'dark' || (theme === 'system' && darkQuery.matches);

function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', isDark(theme) ? '#24201C' : '#FAF7F2');
}

function header(ctx) {
  const { state, sem } = ctx;
  const select = h('select', { class: 'sem-select', 'aria-label': 'Semester wählen', 'data-fkey': 'sem-select' },
    state.semesters.filter((s) => !s.archived).map((s) => h('option', { value: s.id, selected: s.id === sem.id }, s.name)),
    state.semesters.some((s) => s.archived) && h('optgroup', { label: 'Archiv' }, state.semesters.filter((s) => s.archived).map((s) => h('option', { value: s.id, selected: s.id === sem.id }, s.name))));
  select.addEventListener('change', () => store.commit((s) => { s.activeSemesterId = select.value; }, { focus: 'sem-select' }));
  const cur = route();
  const dark = isDark(state.settings.theme);
  return h('header', { class: 'app-header' },
    h('div', { class: 'brand' }, h('span', { class: 'brand-mark', 'aria-hidden': 'true' }), h('span', { class: 'brand-name' }, 'Semester'), select),
    h('nav', { class: 'tabs', 'aria-label': 'Ansichten' },
      Object.entries(ROUTES).map(([key, [label]]) => h('a', { href: `#/${key}`, class: 'tab', 'aria-current': key === cur ? 'page' : null, 'data-fkey': `tab-${key}` }, label))),
    h('button', {
      type: 'button', class: 'btn-icon theme-toggle', 'data-fkey': 'theme', 'aria-label': dark ? 'Helles Design' : 'Dunkles Design', title: dark ? 'Helles Design' : 'Dunkles Design',
      onClick: () => store.commit((s) => { s.settings.theme = dark ? 'light' : 'dark'; }, { focus: 'theme' }),
    }, dark ? icons.sun() : icons.moon()));
}

const app = document.getElementById('app');
let lastRoute = null;

function render({ focus } = {}) {
  const state = store.get();
  const sem = activeSemester(state);
  applyTheme(state.settings.theme);
  closeMenu();
  const focusKey = focus ?? document.activeElement?.closest?.('[data-fkey]')?.dataset.fkey;
  const scrollY = window.scrollY;
  const gridScroll = new Map([...app.querySelectorAll('.module[data-mid] .grid-wrap')].map((w) => [w.closest('.module').dataset.mid, w.scrollLeft]));
  const ctx = {
    store, state, sem, settings: state.settings,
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
    const prev = gridScroll.get(w.closest('.module').dataset.mid);
    const cur = w.querySelector('thead th.is-current');
    w.scrollLeft = prev ?? (cur ? cur.offsetLeft - w.clientWidth / 2 : 0);
  }
  if (lastRoute === r) window.scrollTo(0, scrollY);
  else if (lastRoute !== null) { window.scrollTo(0, 0); document.getElementById('main').focus({ preventScroll: true }); }
  lastRoute = r;
  if (focusKey) app.querySelector(`[data-fkey="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
}

store.subscribe((_, meta) => {
  if (!meta?.undoable) invalidateUndo();
  render(meta);
});
window.addEventListener('hashchange', () => render());
darkQuery.addEventListener('change', () => render());
// The current week can change while the app stays open.
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
render();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Service Worker nicht registriert', e));
}
