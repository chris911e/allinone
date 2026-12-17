// Forecast view. Everything here is an estimate and labelled as such.
import { h } from './dom.ts';
import { rangeBar } from './charts.ts';
import { badge } from './overview.ts';
import { ASSUMED_WEIGHT, fmt } from '../model.ts';
import { computeVornote, parseGrade, roundGrade } from '../grades.ts';
import { TARGETS, openAssessments, projectVornote, requiredExam, semesterForecast } from '../forecast.ts';
import { findRow } from '../ops.ts';
import type { RequiredExam } from '../forecast.ts';
import type { Ctx, Module, WeightedPart } from '../types.ts';

const ui: { custom: number | null } = { custom: null };

function requiredCell(res: RequiredExam): HTMLElement {
  if (res.status === 'safe') return h('span', { class: 'req safe' }, 'schon sicher');
  if (res.status === 'unreachable') return h('span', { class: 'req unreachable' }, 'nicht erreichbar');
  return h('span', { class: 'req num' }, fmt(res.value));
}

function moduleForecast(ctx: Ctx, m: Module): HTMLElement {
  const { weeks } = ctx.sem;
  const { rounding, thresholds } = ctx.settings;
  const noRule = m.vornote.kind === 'none';
  const v = computeVornote(m, weeks);
  const assumed = m.pruefung.gewichtVornote == null && !noRule;
  const w = noRule ? 0 : m.pruefung.gewichtVornote ?? ASSUMED_WEIGHT;
  const proj = projectVornote(m, weeks);
  const ruleRowWithoutWeeks = proj && !openAssessments(m, weeks).length && [m.vornote.rowId, ...(m.vornote.parts || []).map((p: WeightedPart) => p.rowId)].some((id) => id && !findRow(m, id)?.activeWeeks);

  const targets = [...TARGETS, ...(ui.custom != null && !TARGETS.includes(ui.custom) ? [ui.custom] : [])];
  const canCompute = noRule || v != null;

  // what-if slider
  const start = m.pruefung.note ?? Math.max(4, v ?? 4);
  const out = h('strong', { class: 'num whatif-value' });
  const outBadge = h('span');
  const outExam = h('span', { class: 'num' });
  const slider = h('input', { type: 'range', min: 1, max: 6, step: 0.1, value: start, 'aria-label': `Prüfungsnote ${m.kuerzel} simulieren` });
  const upd = () => {
    const exam = +slider.value;
    const raw = noRule ? exam : w * v! + (1 - w) * exam;
    const val = roundGrade(raw, rounding);
    outExam.textContent = exam.toFixed(1);
    out.textContent = fmt(val);
    outBadge.replaceChildren(badge(val, thresholds) || '');
  };
  slider.addEventListener('input', upd);
  if (canCompute) upd();

  return h('article', { class: 'card forecast-card', style: { '--mod': m.color } },
    h('header', { class: 'fc-head' },
      h('span', { class: 'mod-dot', 'aria-hidden': 'true' }), h('h3', null, m.kuerzel),
      h('span', { class: 'spacer' }),
      h('span', { class: 'chip-static num' }, noRule ? 'nur Prüfung' : `Vornote ${fmt(v)}`),
      !noRule && h('span', { class: assumed ? 'chip-static missing' : 'chip-static' }, assumed ? `Annahme ${Math.round(w * 100)}/${Math.round((1 - w) * 100)} · Gewichtung fehlt noch` : `${Math.round(w * 100)}/${Math.round((1 - w) * 100)}`)),

    proj && proj.open.length > 0 && h('div', { class: 'projection' },
      h('p', { class: 'small' }, `Hochrechnung Vornote · ${proj.open.length} offene Bewertung${proj.open.length === 1 ? '' : 'en'} (W${proj.open.map((o) => o.week).join(', W')})`),
      h('dl', { class: 'mini-stats num' },
        h('div', null, h('dt', null, 'aktuell'), h('dd', null, fmt(proj.current))),
        h('div', null, h('dt', null, 'mit Ø'), h('dd', null, fmt(proj.expected))),
        h('div', null, h('dt', null, 'mit Trend'), h('dd', null, fmt(proj.trend))),
        h('div', null, h('dt', null, 'Bandbreite'), h('dd', null, `${fmt(proj.min)} – ${fmt(proj.max)}`)))),
    ruleRowWithoutWeeks && h('p', { class: 'small muted' }, 'Tipp: Lege bei der Noten-Zeile die aktiven Wochen fest, dann erkennt die Hochrechnung offene Bewertungen.'),

    canCompute ? h('div', { class: 'fc-body' },
      h('table', { class: 'req-table' },
        h('caption', { class: 'small muted' }, 'Benötigte Prüfungsnote'),
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Ziel'), h('th', { scope: 'col' }, 'Prüfung'))),
        h('tbody', null, targets.map((t) => h('tr', { class: t === ui.custom ? 'is-custom' : null },
          h('th', { scope: 'row', class: 'num' }, t.toFixed(2)),
          h('td', null, requiredCell(requiredExam({ vornote: noRule ? null : v, weight: w, target: t, rounding }))))))),
      h('div', { class: 'whatif' },
        h('span', { class: 'small muted' }, 'Was wäre wenn'),
        h('label', { class: 'whatif-line' }, h('span', null, 'Prüfung ', outExam), slider),
        h('div', { class: 'whatif-result' }, h('span', { class: 'small' }, 'Endnote'), out, outBadge)))
      : h('p', { class: 'muted small' }, 'Vornote fehlt noch: Regel oder Noten erfassen, dann wird gerechnet.'));
}

export function renderForecast(ctx: Ctx): HTMLElement {
  const { sem, settings } = ctx;
  const mods = sem.modules.filter((m) => !m.archived);
  const f = semesterForecast(mods, { weeks: sem.weeks, rounding: settings.rounding });
  const custom = h('input', { type: 'text', inputmode: 'decimal', class: 'custom-target', placeholder: 'z. B. 5.25', value: ui.custom ?? '', 'data-fkey': 'custom-target', 'aria-label': 'Eigene Zielnote' });
  custom.addEventListener('change', () => {
    const v = parseGrade(custom.value);
    ui.custom = Number.isNaN(v) ? null : v;
    ctx.rerender({ focus: 'custom-target' });
  });

  return h('div', { class: 'view view-forecast' },
    h('p', { class: 'estimate-note' }, 'Alle Werte auf dieser Seite sind Schätzungen. Sie beruhen auf deinen bisherigen Noten und den unten genannten Annahmen.'),
    h('section', { class: 'card semester-forecast' },
      h('h2', null, 'Semester-Prognose ', h('small', { class: 'muted' }, '(Schätzung)')),
      f.expected == null ? h('p', { class: 'muted' }, 'Noch zu wenig Daten für eine Prognose.') : [
        h('div', { class: 'sf-numbers' },
          h('div', null, h('span', { class: 'k' }, 'erwartet'), h('strong', { class: 'num big' }, fmt(f.expected)), badge(f.expected, settings.thresholds)),
          h('div', null, h('span', { class: 'k' }, 'Bereich'), h('strong', { class: 'num' }, `${fmt(f.min)} – ${fmt(f.max)}`))),
        rangeBar(f),
        h('ul', { class: 'assumptions small muted' },
          h('li', null, 'Annahme: Die Prüfung fällt etwa wie die Vornote aus (±0.5).'),
          f.assumedWeight && h('li', null, `Wo die Gewichtung fehlt, wird ${Math.round(ASSUMED_WEIGHT * 100)}/${Math.round((1 - ASSUMED_WEIGHT) * 100)} angenommen.`),
          !f.weighted && h('li', null, 'Ungewichtet, weil ECTS fehlen.'),
          f.excluded.length > 0 && h('li', null, `Nicht berücksichtigt (keine Vornote, keine Prüfungsnote): ${f.excluded.join(', ')}`)),
      ]),
    h('div', { class: 'section-head' },
      h('h2', null, 'Pro Modul'),
      h('label', { class: 'inline-field' }, h('span', { class: 'small' }, 'Eigene Zielnote'), custom)),
    h('div', { class: 'forecast-grid' }, mods.map((m) => moduleForecast(ctx, m))));
}
