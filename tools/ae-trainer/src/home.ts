// Start page: what is due, the quiz, and learning week by week.
import { app, save, show } from './app.ts';
import { h, type Child } from './dom.ts';
import { cardOf, plural, shuffle, tally } from './logic.ts';
import { bar, legend, wordsOf } from './parts.ts';
import { practice } from './study.ts';
import type { Week } from './types.ts';

const mode = (title: string, text: Child, action: Node): HTMLElement =>
  h('li', null, h('div', null, h('h2', null, title), h('p', { class: 'muted' }, text)), action);

function weekRow(week: Week): HTMLElement {
  const words = wordsOf(week);
  const t = tally(words, app.progress);
  const done = words.filter((w) => w.id in app.progress.run).length;
  const repeating = (app.progress.repeats[week.id] ?? 0) > 0;
  const hash = `#/woche/${week.id}`;
  const label = (action: string) => ({ class: 'btn', 'aria-label': `${week.label} ${week.title}: ${action}` });
  const repeat = async () => { if (await save('runs/restart', 'POST', { week: week.id, all: true })) location.hash = hash; };
  return h('li', null,
    h('span', { class: 'week' }, week.label),
    h('div', { class: 'topic' }, week.title, bar(t), h('span', { class: 'muted sub' }, `${t.kann} von ${words.length} kann ich`, done > 0 && done < words.length && `, Runde: ${done}/${words.length}`)),
    done === words.length
      ? h('button', { type: 'button', ...label('Wiederholen'), onClick: () => void repeat() }, 'Wiederholen')
      : h('a', { ...label(done || repeating ? 'Weiter' : 'Lernen'), href: hash }, done || repeating ? 'Weiter' : 'Lernen'));
}

export function home(): void {
  const { content: { cards, weeks }, progress } = app;
  const due = cards.filter((w) => cardOf(progress, w.id).is_due);
  const last = progress.quizzes.find((q) => q.answered > 0);
  show(h('div', null,
    h('h1', null, 'Academic English'),
    h('div', { class: 'overview' }, bar(tally(cards, progress)),
      legend(tally(cards, progress), progress.today > 0 && h('span', { class: 'plain' }, `Heute ${progress.today} beantwortet${progress.streak > 1 ? `, ${progress.streak} Tage in Folge` : ''}`))),
    h('ul', { class: 'box modes' },
      mode('Quiz', ['Eintippen, auswählen und anwenden, mit den Semesterwochen deiner Wahl.', last && ` Zuletzt ${last.correct} von ${last.answered} richtig.`],
        h('a', { class: 'btn primary', href: '#/quiz' }, 'Zum Quiz')),
      due.length > 0 && mode('Heute fällig', `${plural(due.length, 'Karte ist', 'Karten sind')} wieder dran, gemischt aus allen Wochen.`,
        h('button', { type: 'button', class: 'btn', onClick: () => practice('Heute fällig', shuffle(due)) }, 'Üben'))),
    h('h2', null, 'Nach Semesterwoche'),
    h('ul', { class: 'box weeks' }, weeks.map(weekRow))));
}
