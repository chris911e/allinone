// Statistics: progress over time, from the review log on the server.
import { ApiError, app, read, show } from './app.ts';
import { chart } from './charts.ts';
import { h, type Child } from './dom.ts';
import { niceTicks, plural, summarize } from './logic.ts';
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
  const total = app.content.cards.length;
  const { days, known, gained, answers, right, learned, span } = summarize(all, range);
  const x = days.map((d) => dates(localDate(d.day)));
  const unknown = days.at(-1)!.unknown;
  const from = localDate(days[0]!.day);
  const taken = app.progress.quizzes.filter((q) => q.answered > 0);
  const quizzes = taken.filter((q) => new Date(q.at) >= from).reverse().map((q) => ({ ...q, x: dates(new Date(q.at)) }));

  return [
    h('div', { class: 'box tiles' },
      tile('Kann ich', known, `von ${total} (${gained < 0 ? '−' : '+'}${Math.abs(gained)})`),
      tile('Antworten', answers, 'im Zeitraum'),
      tile('Richtig', percent(right, answers), 'der Antworten'),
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
        ticks: niceTicks(total).filter((t) => t <= total), top: total, ref: { value: total, label: 'Alle Wörter' },
      })),
    h('section', { class: 'box chart' },
      h('h2', null, 'Antworten pro Tag'),
      h('p', { class: 'legend' }, h('span', { class: 'kann' }, 'richtig'), h('span', { class: 'nicht' }, 'falsch')),
      chart({
        kind: 'columns', label: 'Antworten pro Tag', x,
        series: [
          { label: 'richtig', color: 'kann', values: days.map((d) => d.right) },
          { label: 'falsch', color: 'nicht', values: days.map((d) => d.answers - d.right) },
        ],
        ticks: niceTicks(Math.max(...days.map((d) => d.answers))),
      })),
    taken.length > 0 && h('section', { class: 'box chart' },
      h('h2', null, 'Quiz'),
      h('p', { class: 'muted' }, quizzes.length ? 'Anteil richtiger Antworten in jedem Quiz, ältestes links.' : 'Kein Quiz in diesem Zeitraum.'),
      quizzes.length > 0 && chart({
        kind: 'line', label: 'Anteil richtiger Antworten in jedem Quiz', x: quizzes.map((q) => ({ short: q.x.short, long: `${q.x.long}, ${q.correct} von ${q.answered}` })),
        series: [{ label: 'richtig', color: 'plain', values: quizzes.map((q) => Math.round((100 * q.correct) / q.answered)) }],
        ticks: [0, 25, 50, 75, 100], format: (v) => `${v}%`,
      })),
    h('details', { class: 'box' }, h('summary', null, h('span', null, 'Zahlen als Tabelle')),
      h('div', { class: 'numbers', tabindex: 0 },
        table(['Tag', 'Kann ich', 'Kann ich nicht', 'Antworten', 'Richtig'],
          days.map((d, i) => [x[i]!.long, d.known, d.unknown, d.answers, percent(d.right, d.answers)]).reverse()),
        quizzes.length > 0 && table(['Quiz', 'Richtig', 'Anteil'],
          quizzes.map((q) => [q.x.long, `${q.correct}/${q.answered}`, percent(q.correct, q.answered)]).reverse()))),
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
