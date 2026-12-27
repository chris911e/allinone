// Flashcards: think or answer aloud, look at the answer, then say whether you can do it.
import { app, save, show } from './app.ts';
import { calm, h } from './dom.ts';
import { home } from './home.ts';
import { plural, shuffle } from './logic.ts';
import { bar, labels, noteField, prompt, solution, starButton } from './parts.ts';
import type { Question } from './types.ts';

interface Round {
  title: string;
  total: number;
  open: Question[];
  /** Answered cards, and whether they were known. */
  known: () => Record<number, boolean>;
  answer: (id: number, known: boolean) => Promise<boolean>;
  undo: (id: number, review: number) => Promise<boolean>;
  finish: () => void;
}

/** Through all questions in random order. The server remembers which are done, so you can stop anywhere. */
export function cruise(): void {
  const { questions } = app.content;
  const restart = async (all: boolean) => { if (await save('cruise/restart', 'POST', { all })) cruise(); };
  run({
    title: 'Alle Fragen',
    total: questions.length,
    open: shuffle(questions.filter((q) => !(q.id in app.progress.cruise))),
    known: () => app.progress.cruise,
    answer: (id, known) => save('reviews', 'POST', { card: id, rating: known ? 2 : 0, cruise: true }),
    undo: (_, review) => save(`reviews/${review}`, 'DELETE'),
    finish: () => summary('Alle Fragen', app.progress.cruise, () => void restart(false), h('button', { type: 'button', class: 'btn', onClick: () => void restart(true) }, 'Von vorne beginnen')),
  });
}

/** One round with the given cards. */
export function practice(title: string, cards: Question[]): void {
  const known: Record<number, boolean> = {};
  run({
    title,
    total: cards.length,
    open: cards,
    known: () => known,
    answer: async (id, yes) => {
      const ok = await save('reviews', 'POST', { card: id, rating: yes ? 2 : 0 });
      if (ok) known[id] = yes;
      return ok;
    },
    undo: async (id, review) => {
      const ok = await save(`reviews/${review}`, 'DELETE');
      if (ok) delete known[id];
      return ok;
    },
    finish: () => summary(title, known, () => practice(title, shuffle(cards.filter((q) => !known[q.id])))),
  });
}

function count(known: Record<number, boolean>, total: number) {
  const values = Object.values(known);
  const kann = values.filter(Boolean).length;
  return { kann, nicht: values.length - kann, neu: total - values.length };
}

function run(round: Round): void {
  const queue = [...round.open];
  if (!queue.length) { round.finish(); return; }
  const history: { card: Question; review: number }[] = [];
  let open = false;
  let busy = false;

  const status = h('div', { class: 'status' });
  const card = h('article', { class: 'box card', tabindex: -1 });
  const undo = h('button', { type: 'button', class: 'link', onClick: () => void back() }, 'Rückgängig');

  const paint = () => {
    const q = queue[0]!;
    const t = count(round.known(), round.total);
    status.replaceChildren(
      h('p', { class: 'legend' },
        h('span', { class: 'nicht' }, `${t.nicht} kann ich nicht`),
        h('span', { class: 'plain' }, `${t.kann + t.nicht} von ${round.total}`),
        h('span', { class: 'kann' }, `${t.kann} kann ich`)),
      bar(t));
    undo.hidden = !history.length;
    card.replaceChildren(
      h('div', { class: 'box-head' }, labels(q), h('span', { class: 'spacer' }), starButton(q.id)),
      prompt(q),
      open ? solution(q) : h('button', { type: 'button', class: 'reveal', onClick: reveal }, 'Antwort anzeigen'),
      ...(open ? [noteField(q.id)] : []));
  };

  const reveal = () => {
    if (busy || open) return;
    open = true;
    paint();
    card.focus({ preventScroll: true });
  };

  const rate = async (known: boolean) => {
    if (busy) return;
    busy = true;
    const q = queue[0]!;
    if (await round.answer(q.id, known)) {
      history.push({ card: q, review: app.progress.last_review! });
      if (!calm()) await card.animate([{}, { opacity: 0, transform: `translateX(${known ? 48 : -48}px)` }], { duration: 130, easing: 'ease-in' }).finished.catch(() => {});
      queue.shift();
      open = false;
      if (!card.isConnected) return; // left meanwhile
      if (!queue.length) { round.finish(); return; }
      paint();
      window.scrollTo(0, 0);
      card.focus({ preventScroll: true });
      if (!calm()) card.animate([{ opacity: 0 }, {}], { duration: 130 });
    }
    busy = false;
  };

  const back = async () => {
    const step = history.at(-1);
    if (busy || !step) return;
    busy = true;
    if (await round.undo(step.card.id, step.review)) {
      history.pop();
      queue.unshift(step.card);
      open = true;
      paint();
      card.focus({ preventScroll: true });
    }
    busy = false;
  };

  paint();
  show(h('div', { class: 'study' },
    h('div', { class: 'title' }, h('h1', null, round.title), undo, h('button', { type: 'button', class: 'link', onClick: leave }, 'Beenden')),
    status, card,
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn no', onClick: () => void rate(false) }, h('kbd', null, '←'), 'Kann ich nicht'),
      h('button', { type: 'button', class: 'btn yes', onClick: () => void rate(true) }, 'Kann ich', h('kbd', null, '→'))),
    h('p', { class: 'keys muted' }, 'Leertaste zeigt die Antwort, ← und → bewerten, Z macht rückgängig.')), {
    keys: (key) => {
      if (key === ' ' || key === 'Enter') reveal();
      else if (key === 'ArrowLeft') void rate(false);
      else if (key === 'ArrowRight') void rate(true);
      else if (key === 'z') void back();
      else return false;
      return true;
    },
  });
}

function leave(): void {
  if (location.hash === '#/alle') location.hash = '#/';
  else home();
}

function summary(title: string, known: Record<number, boolean>, again: () => void, extra?: Node): void {
  const t = count(known, Object.keys(known).length);
  const weak = app.content.questions.filter((q) => known[q.id] === false);
  show(h('div', { class: 'study' },
    h('h1', null, title),
    h('p', { class: 'lead' }, t.nicht ? `Du kannst ${t.kann} von ${t.kann + t.nicht} Fragen.` : `Du kannst alle ${t.kann} Fragen.`),
    bar(t),
    h('div', { class: 'row' },
      t.nicht > 0 && h('button', { type: 'button', class: 'btn primary', onClick: again }, `${plural(t.nicht, 'Frage', 'Fragen')} nochmals`),
      extra,
      h('button', { type: 'button', class: 'btn', onClick: leave }, 'Fertig')),
    weak.length > 0 && [h('h2', null, 'Kannst du noch nicht'), h('ul', { class: 'box list' }, weak.map((q) => h('li', null, h('span', null, q.question.split('\n')[0]), h('span', { class: 'label' }, q.topic))))]));
}
