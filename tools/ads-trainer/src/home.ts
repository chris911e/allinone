// Start page: the three ways to learn, and practice by topic.
import { app, show } from './app.ts';
import { h, type Child } from './dom.ts';
import { cardOf, filterQuestions, gradeOf, plural, shuffle, tally, type Filter } from './logic.ts';
import { bar } from './parts.ts';
import { practice } from './study.ts';
import { DIFFICULTIES } from './types.ts';

// Kept while the page is open, so the choice survives a round.
const filter: Filter = { topics: new Set(), difficulty: '', status: '' };

const STATUSES = [['', 'Kann ich: egal'], ['neu', 'Noch nie gesehen'], ['nicht', 'Kann ich nicht'], ['kann', 'Kann ich'], ['gemerkt', 'Gemerkt']] as const;

const mode = (title: string, text: Child, action: Node): HTMLElement =>
  h('li', null, h('div', null, h('h2', null, title), h('p', { class: 'muted' }, text)), action);

export function home(): void {
  const { content: { questions, topics }, progress } = app;
  const all = tally(questions, progress);
  const due = questions.filter((q) => cardOf(progress, q.id).is_due);
  const done = questions.filter((q) => q.id in progress.cruise).length;
  const last = progress.exams[0];

  const start = h('button', { type: 'button', class: 'btn', onClick: () => practice('Nach Thema', shuffle(filterQuestions(questions, progress, filter))) });
  const update = () => {
    const n = filterQuestions(questions, progress, filter).length;
    start.disabled = !n;
    start.textContent = n ? `${plural(n, 'Frage', 'Fragen')} üben` : 'Keine Fragen';
  };
  const select = (label: string, options: readonly (readonly [string, string])[], value: string, set: (v: string) => void) =>
    h('select', { 'aria-label': label, onChange: (e: Event) => { set((e.target as HTMLSelectElement).value); update(); } },
      options.map(([v, text]) => h('option', { value: v, selected: v === value }, text)));
  update();

  show(h('div', null,
    h('h1', null, 'Mündliche Prüfung ADS'),
    h('div', { class: 'overview' }, bar(all),
      h('p', { class: 'legend' },
        h('span', { class: 'kann' }, `${all.kann} kann ich`),
        h('span', { class: 'nicht' }, `${all.nicht} kann ich nicht`),
        h('span', { class: 'neu' }, `${all.neu} neu`),
        progress.today > 0 && h('span', { class: 'plain' }, `Heute ${progress.today} beantwortet${progress.streak > 1 ? `, ${progress.streak} Tage in Folge` : ''}`))),
    h('ul', { class: 'box modes' },
      mode('Alle Fragen',
        done === 0 ? `Zufällig durch alle ${questions.length} Fragen.` : done < questions.length ? `${done} von ${questions.length} beantwortet. Du machst dort weiter, wo du warst.` : 'Einmal durch. Schau dir das Ergebnis an.',
        h('a', { class: 'btn primary', href: '#/alle' }, done === 0 ? 'Starten' : done < questions.length ? 'Weiter' : 'Ergebnis')),
      due.length > 0 && mode('Wiederholen', `${plural(due.length, 'Frage ist', 'Fragen sind')} heute wieder fällig.`,
        h('button', { type: 'button', class: 'btn', onClick: () => practice('Wiederholen', shuffle(due)) }, 'Wiederholen')),
      mode('Prüfung', ['6 zufällige Fragen, 20 Minuten.', last && ` Letzte Note: ${gradeOf(last.points, last.count).toFixed(1)}`],
        h('a', { class: 'btn', href: '#/pruefung' }, 'Zur Prüfung'))),
    h('h2', null, 'Nach Thema'),
    h('div', { class: 'box topics' },
      h('div', { class: 'box-head' },
        select('Schwierigkeit', [['', 'Schwierigkeit: alle'], ...DIFFICULTIES.map((d) => [d, d] as const)], filter.difficulty, (v) => { filter.difficulty = v as Filter['difficulty']; }),
        select('Kann ich es?', STATUSES, filter.status, (v) => { filter.status = v as Filter['status']; }),
        h('span', { class: 'spacer' }), start),
      topics.map((topic) => {
        const t = tally(questions.filter((q) => q.topic === topic), progress);
        return h('label', null,
          h('input', { type: 'checkbox', checked: filter.topics.has(topic), onChange: (e: Event) => { if ((e.target as HTMLInputElement).checked) filter.topics.add(topic); else filter.topics.delete(topic); update(); } }),
          h('span', { class: 'topic' }, topic), bar(t),
          h('span', { class: 'count', title: 'Kann ich / alle' }, `${t.kann}/${t.kann + t.nicht + t.neu}`));
      }))));
}
