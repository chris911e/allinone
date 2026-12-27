// Searchable list of all questions with answers.
import { app, show } from './app.ts';
import { h } from './dom.ts';
import { cardOf, plural, statusOf } from './logic.ts';
import { codeBlock, graph, noteField, solution, starButton } from './parts.ts';
import type { Question } from './types.ts';

function row(q: Question): HTMLElement {
  const details = h('details', { onToggle: () => {
    if (details.open && details.children.length === 1) details.append(h('div', { class: 'card' },
      (q.code || q.figure) && h('div', { class: 'prompt' }, q.code && codeBlock(q.code), q.figure && graph(q.figure)),
      solution(q), noteField(q.id),
      h('div', { class: 'box-foot' }, h('span', { class: 'muted' }, `Nr. ${q.id}, ${q.difficulty}`), h('span', { class: 'spacer' }), starButton(q.id))));
  } }, h('summary', null, h('i', { class: `dot ${statusOf(cardOf(app.progress, q.id))}` }), h('span', null, q.question)));
  return details;
}

export function catalog(): void {
  const { questions, topics } = app.content;
  const count = h('p', { class: 'muted', role: 'status' });
  const list = h('div');
  const draw = (term: string) => {
    const words = term.toLowerCase().split(/\s+/).filter(Boolean);
    const found = questions.filter((q) => {
      const text = [q.topic, q.question, q.answer, q.more, cardOf(app.progress, q.id).note].join(' ').toLowerCase();
      return words.every((w) => text.includes(w));
    });
    count.textContent = plural(found.length, 'Frage', 'Fragen');
    list.replaceChildren(...topics.flatMap((t) => {
      const rows = found.filter((q) => q.topic === t);
      return rows.length ? [h('h2', null, t), h('div', { class: 'box' }, rows.map(row))] : [];
    }));
  };
  draw('');
  show(h('div', null,
    h('h1', null, 'Katalog'),
    h('div', { class: 'search' }, h('input', { type: 'search', placeholder: 'Fragen und Antworten durchsuchen', 'aria-label': 'Suchen', onInput: (e: Event) => draw((e.target as HTMLInputElement).value) }), count),
    list));
}
