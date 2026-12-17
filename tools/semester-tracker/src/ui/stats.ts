// Statistics view.
import { h } from './dom.ts';
import { pctBar, sparkline, weekBars } from './charts.ts';
import { fmt, pct } from '../model.ts';
import { backlog, gradeStats, labelCompletion, moduleCompletion, streak, weeklyTotals } from '../stats.ts';
import type { Counts } from '../stats.ts';
import type { Ctx } from '../types.ts';

const rateRow = (label: string, c: Counts, color: string | null, sub?: string) => h('li', { class: 'rate-row' },
  h('span', { class: 'rate-label' }, color && h('span', { class: 'mod-dot', style: { '--mod': color }, 'aria-hidden': 'true' }), label, sub && h('small', { class: 'muted' }, sub)),
  pctBar(c.rate, color),
  h('span', { class: 'rate-value num' }, pct(c.rate)),
  h('small', { class: 'rate-count num muted' }, `${c.done}/${c.done + c.missed}`));

export function renderStats(ctx: Ctx): HTMLElement {
  const { sem, cw } = ctx;
  const weeks = sem.weeks;
  const mods = sem.modules.filter((m) => !m.archived);
  let done = 0;
  let missed = 0;
  const perModule = mods.map((m) => { const c = moduleCompletion(m, weeks); done += c.done; missed += c.missed; return { m, c }; });
  const st = streak(mods, weeks, cw);
  const back = backlog(mods, weeks, cw);
  const graded = mods.map((m) => ({ m, g: gradeStats(m, weeks) })).filter((x) => x.g.count > 0);
  const tile = (label: string, value: string, sub: string) => h('div', { class: 'tile' }, h('span', { class: 'tile-label' }, label), h('strong', { class: 'tile-value num' }, value), sub && h('small', { class: 'tile-sub' }, sub));

  return h('div', { class: 'view view-stats' },
    h('section', { class: 'tiles', 'aria-label': 'Kennzahlen' },
      tile('Gesamtquote', pct(done + missed ? done / (done + missed) : null), `${done} ✓ · ${missed} ✗`),
      tile('Streak', `${st.current} ${st.current === 1 ? 'Woche' : 'Wochen'}`, `Bestwert ${st.best}, alles erledigt`),
      tile('Rückstand', String(back.length), 'letzte 2 Wochen')),

    h('div', { class: 'two-col' },
      h('section', { class: 'card' }, h('h2', null, 'Quote pro Modul'),
        perModule.length ? h('ul', { class: 'rates' }, perModule.map(({ m, c }) => rateRow(m.kuerzel, c, m.color))) : h('p', { class: 'muted' }, 'Keine Module.')),
      h('section', { class: 'card' }, h('h2', null, 'Quote pro Zeile'),
        h('p', { class: 'muted small' }, 'Über alle Module, die diese Zeile haben.'),
        h('ul', { class: 'rates' }, labelCompletion(mods, weeks).map((l) => rateRow(l.label, l, null, `${l.modules} ${l.modules === 1 ? 'Modul' : 'Module'}`))))),

    h('section', { class: 'card' }, h('h2', null, 'Verlauf pro Woche'),
      h('div', { class: 'legend' }, h('span', { class: 'lg lg-done' }, 'erledigt'), h('span', { class: 'lg lg-missed' }, 'verpasst')),
      weekBars(weeklyTotals(mods, weeks), cw)),

    h('div', { class: 'two-col' },
      h('section', { class: 'card' }, h('h2', null, 'Noten-Verlauf'),
        graded.length ? h('ul', { class: 'sparks' }, graded.map(({ m, g }) => h('li', null,
          h('div', { class: 'spark-head' }, h('span', { class: 'mod-dot', style: { '--mod': m.color }, 'aria-hidden': 'true' }), h('strong', null, m.kuerzel)),
          sparkline(g.points, weeks, { color: m.color, label: `Noten ${m.kuerzel}: ${g.points.map((p) => p.value).join(', ')}` }),
          h('dl', { class: 'mini-stats num' },
            h('div', null, h('dt', null, 'Beste'), h('dd', null, fmt(g.best))),
            h('div', null, h('dt', null, 'Ø'), h('dd', null, fmt(g.mean))),
            h('div', null, h('dt', null, 'σ'), h('dd', null, fmt(g.sd))))))) : h('p', { class: 'muted' }, 'Noch keine Noten erfasst.')),
      h('section', { class: 'card' }, h('h2', null, 'Rückstand'),
        h('p', { class: 'muted small' }, 'Alles mit ✗ aus den letzten zwei Wochen, das du nachholen solltest.'),
        back.length ? h('ul', { class: 'backlog' }, back.map((b) => h('li', null,
          h('span', { class: 'mod-dot', style: { '--mod': b.color }, 'aria-hidden': 'true' }),
          h('strong', null, b.kuerzel), h('span', null, b.label), h('span', { class: 'spacer' }), h('span', { class: 'chip-static num' }, `W${b.week}`))))
          : h('p', { class: 'ok-note' }, 'Nichts offen. Schön!'))));
}
