// Statistics: progress over time, from the review log on the server.
import { ApiError, app, read, show } from './app.ts';
import { chart } from './charts.ts';
import { h, type Child } from './dom.ts';
import { gradeOf, niceTicks, plural, summarize } from './logic.ts';
import type { Day } from './types.ts';

const RANGES = [[14, '14 Tage'], [30, '30 Tage'], [0, 'Alles']] as const;
// Kept while the page is open.
let range: number = 30;

const SHORT = new Intl.DateTimeFormat('de-CH', { day: 'numeric', month: 'numeric' });
const LONG = new Intl.DateTimeFormat('de-CH', { weekday: 'short', day: 'numeric', month: 'long' });
const dates = (d: Date) => ({ short: SHORT.format(d), long: LONG.format(d) });
const localDate = (day: string): Date => new Date(`${day}T00:00`);

const percent = (part: number, all: number): string => (all ? `${Math.round((100 * part) / all)}%` : '–');
const tile = (label: string, value: Child, text: Child): HTMLElement => h('div', null, h('span', null, label), h('strong', null, value), h('span', null, text));
const table = (head: string[], rows: Child[][]): HTMLElement => h('table', null,
  h('thead', null, h('tr', null, head.map((x) => h('th', { scope: 'col' }, x)))),
  h('tbody', null, rows.map((row) => h('tr', null, row.map((x) => h('td', null, x))))));

function body(all: Day[]): Child {
  const total = app.content.questions.length;
  const { days, known, gained, answers, right, learned, span } = summarize(all, range);
  const x = days.map((d) => dates(localDate(d.day)));
  const unknown = days.at(-1)!.unknown;
  const from = localDate(days[0]!.day);
  const exams = app.progress.exams.filter((e) => new Date(e.at) >= from).reverse()
    .map((e) => ({ ...e, grade: gradeOf(e.points, e.count), x: dates(new Date(e.at)) }));

  return [
    h('div', { class: 'box tiles' },
      tile('Kann ich', known, `von ${total} (${gained < 0 ? '−' : '+'}${Math.abs(gained)})`),
      tile('Antworten', answers, 'im Zeitraum'),
      tile('Gewusst', percent(right, answers), 'der Antworten'),
      tile('Lerntage', learned, `von ${plural(span, 'Tag', 'Tagen')}`)),
    h('section', { class: 'box chart' },
      h('h2', null, 'Lernstand'),
      h('p', { class: 'legend' }, h('span', { class: 'kann' }, `${known} kann ich`), h('span', { class: 'nicht' }, `${unknown} kann ich nicht`)),
      chart({
        kind: 'area', label: 'Lernstand am Ende jedes Tages', x,
        series: [
          { label: 'kann ich', color: 'kann', values: days.map((d) => d.known) },
          { label: 'kann ich nicht', color: 'nicht', values: days.map((d) => d.unknown) },
        ],
        ticks: niceTicks(total).filter((t) => t <= total), top: total, ref: { value: total, label: 'Alle Fragen' },
      })),
    h('section', { class: 'box chart' },
      h('h2', null, 'Antworten pro Tag'),
      h('p', { class: 'legend' }, h('span', { class: 'kann' }, 'gewusst'), h('span', { class: 'nicht' }, 'nicht oder teilweise gewusst')),
      chart({
        kind: 'columns', label: 'Antworten pro Tag', x,
        series: [
          { label: 'gewusst', color: 'kann', values: days.map((d) => d.right) },
          { label: 'nicht oder teilweise gewusst', color: 'nicht', values: days.map((d) => d.answers - d.right) },
        ],
        ticks: niceTicks(Math.max(...days.map((d) => d.answers))),
      })),
    app.progress.exams.length > 0 && h('section', { class: 'box chart' },
      h('h2', null, 'Prüfungen'),
      h('p', { class: 'muted' }, exams.length ? 'Richtnote jeder Prüfung, älteste links.' : 'Keine Prüfung in diesem Zeitraum.'),
      exams.length > 0 && chart({
        kind: 'line', label: 'Richtnoten der Prüfungen', x: exams.map((e) => e.x),
        series: [{ label: 'Richtnote', color: 'plain', values: exams.map((e) => e.grade) }],
        ticks: [1, 2, 3, 4, 5, 6], format: (v) => v.toFixed(1), ref: { value: 4, label: 'Genügend' },
      })),
    h('details', { class: 'box' }, h('summary', null, h('span', null, 'Zahlen als Tabelle')),
      h('div', { class: 'numbers', tabindex: 0 },
        table(['Tag', 'Kann ich', 'Kann ich nicht', 'Antworten', 'Gewusst'],
          days.map((d, i) => [x[i]!.long, d.known, d.unknown, d.answers, percent(d.right, d.answers)]).reverse()),
        exams.length > 0 && table(['Prüfung', 'Punkte', 'Richtnote'],
          exams.map((e) => [e.x.long, `${e.points}/${2 * e.count}`, e.grade.toFixed(1)]).reverse()))),
  ];
}

export async function stats(): Promise<void> {
  const content = h('div');
  const buttons = h('div', { class: 'range', role: 'group', 'aria-label': 'Zeitraum', hidden: true });
  show(h('div', null, h('div', { class: 'title' }, h('h1', null, 'Statistik'), buttons), content));
  let all: Day[];
  try {
    all = await read<Day[]>('stats');
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) location.replace('login');
    else content.append(h('p', { class: 'lead' }, 'Die Statistik lässt sich nicht laden. Läuft der Server noch?'));
    return;
  }
  if (!all.length) {
    content.append(h('p', { class: 'lead' }, 'Noch keine Antworten. Sobald du lernst, siehst du hier deinen Fortschritt.'),
      h('div', { class: 'row' }, h('a', { class: 'btn primary', href: '#/' }, 'Lernen')));
    return;
  }
  const draw = () => content.replaceChildren(h('div', null, body(all)));
  buttons.append(...RANGES.map(([days, label]) => h('button', {
    type: 'button', class: 'btn', 'aria-pressed': String(days === range),
    onClick: (e: Event) => {
      range = days;
      for (const b of buttons.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
      draw();
    },
  }, label)));
  buttons.hidden = false;
  draw();
}
