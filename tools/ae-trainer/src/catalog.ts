// Searchable list of all words.
import { app, show } from './app.ts';
import { h } from './dom.ts';
import { cardOf, plain, plural, statusOf } from './logic.ts';
import { back, examples, front, noteField, starButton } from './parts.ts';
import type { Word } from './types.ts';

function row(w: Word): HTMLElement {
  const details = h('details', { onToggle: () => {
    if (details.open && details.children.length === 1) details.append(h('div', { class: 'card open' },
      w.figure && front(w), back(w),
      w.examples.length > 0 && h('div', { class: 'use' }, h('h3', null, 'Beispiel'), examples(w)),
      noteField(w.id), h('div', { class: 'box-foot' }, starButton(w.id))));
  } }, h('summary', null, h('i', { class: `dot ${statusOf(cardOf(app.progress, w.id))}` }), h('span', { class: 'topic' }, w.de), h('span', { class: 'en', lang: 'en' }, plain(w.en).split('\n')[0])));
  return details;
}

export function catalog(): void {
  const { cards, weeks } = app.content;
  const count = h('p', { class: 'muted', role: 'status' });
  const list = h('div');
  const draw = (term: string) => {
    const words = term.toLowerCase().split(/\s+/).filter(Boolean);
    const found = cards.filter((w) => {
      const text = plain([w.de, w.en, ...w.related, cardOf(app.progress, w.id).note].join(' ')).toLowerCase();
      return words.every((x) => text.includes(x));
    });
    count.textContent = plural(found.length, 'Wort', 'Wörter');
    list.replaceChildren(...weeks.flatMap((week) => {
      const rows = found.filter((w) => w.week === week.id);
      return rows.length ? [h('h2', null, `${week.label}: ${week.title}`), h('div', { class: 'box' }, rows.map(row))] : [];
    }));
  };
  draw('');
  show(h('div', null,
    h('h1', null, 'Wörter'),
    h('div', { class: 'search' }, h('input', { type: 'search', placeholder: 'Deutsch oder Englisch suchen', 'aria-label': 'Suchen', onInput: (e: Event) => draw((e.target as HTMLInputElement).value) }), count),
    list));
}
