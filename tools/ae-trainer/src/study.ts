// Flashcards, German to English: turn the card, fill in the example, say whether you knew the word.
import { app, save, show } from './app.ts';
import { calm, h } from './dom.ts';
import { plural, runOrder, shuffle, type Tally } from './logic.ts';
import { back, bar, front, noteField, starButton, useField, weakList, weekOf, wordsOf } from './parts.ts';
import type { Week, Word } from './types.ts';

interface Round {
  title: string;
  words: Word[];
  open: Word[];
  /** Answered cards, and whether they were known. */
  known: () => Record<number, boolean>;
  answer: (id: number, known: boolean) => Promise<boolean>;
  undo: (id: number, review: number) => Promise<boolean>;
  finish: () => void;
  restart?: () => void;
}

/** One week. The server remembers which cards are done, so you can stop anywhere. Repetitions are shuffled. */
export function studyWeek(week: Week): void {
  const words = wordsOf(week);
  const title = `${week.label}: ${week.title}`;
  const restart = async (all: boolean) => { if (await save('runs/restart', 'POST', { week: week.id, all })) studyWeek(week); };
  run({
    title,
    words,
    open: runOrder(words.filter((w) => !(w.id in app.progress.run)), app.progress.repeats[week.id] ?? 0),
    known: () => app.progress.run,
    answer: (id, correct) => save('reviews', 'POST', { card: id, kind: 'card', correct, run: true }),
    undo: (_, review) => save(`reviews/${review}`, 'DELETE'),
    finish: () => summary(title, words, app.progress.run, () => void restart(false), () => void restart(true)),
    restart: () => void restart(true),
  });
}

/** One round with the given cards, without a saved position. */
export function practice(title: string, words: Word[]): void {
  const known: Record<number, boolean> = {};
  run({
    title,
    words,
    open: words,
    known: () => known,
    answer: async (id, correct) => {
      const ok = await save('reviews', 'POST', { card: id, kind: 'card', correct });
      if (ok) known[id] = correct;
      return ok;
    },
    undo: async (id, review) => {
      const ok = await save(`reviews/${review}`, 'DELETE');
      if (ok) delete known[id];
      return ok;
    },
    finish: () => summary(title, words, known, () => practice(title, shuffle(words.filter((w) => !known[w.id])))),
  });
}

function count(words: Word[], known: Record<number, boolean>): Tally {
  const t: Tally = { kann: 0, nicht: 0, neu: 0 };
  for (const { id } of words) t[known[id] === undefined ? 'neu' : known[id] ? 'kann' : 'nicht']++;
  return t;
}

function run(round: Round): void {
  const queue = [...round.open];
  if (!queue.length) { round.finish(); return; }
  const history: { word: Word; review: number }[] = [];
  let open = false;
  let busy = false;

  const status = h('div', { class: 'status' });
  const card = h('article', { class: 'box card', tabindex: -1 });
  const undo = h('button', { type: 'button', class: 'link', onClick: () => void goBack() }, 'Rückgängig');
  const again = h('button', { type: 'button', class: 'link', onClick: round.restart }, 'Neu mischen');

  const paint = () => {
    const w = queue[0]!;
    const t = count(round.words, round.known());
    status.replaceChildren(
      h('p', { class: 'legend' },
        h('span', { class: 'nicht' }, `${t.nicht} kann ich nicht`),
        h('span', { class: 'plain' }, `${t.kann + t.nicht} von ${round.words.length}`),
        h('span', { class: 'kann' }, `${t.kann} kann ich`)),
      bar(t));
    undo.hidden = !history.length;
    again.hidden = !round.restart || t.neu === round.words.length;
    card.classList.toggle('open', open);
    card.replaceChildren(
      h('div', { class: 'box-head' }, h('span', { class: 'label' }, weekOf(w).label), h('span', { class: 'spacer' }), starButton(w.id)),
      ...(open
        ? [front(w), back(w), ...(w.examples.length ? [useField(w, async (correct) => {
            const ok = await save('reviews', 'POST', { card: w.id, kind: 'use', correct });
            if (ok) card.focus({ preventScroll: true }); // so that the arrow keys work again
            return ok;
          })] : []), noteField(w.id)]
        : [h('button', { type: 'button', class: 'flip', onClick: () => void reveal() }, front(w), h('span', { class: 'muted' }, 'Umdrehen'))]));
  };

  const turn = async (from: number, to: number) => {
    if (calm()) return;
    const side = (deg: number) => ({ transform: `perspective(1200px) rotateX(${deg}deg)` });
    await card.animate([side(from), side(to)], { duration: 120, easing: from ? 'ease-out' : 'ease-in' }).finished.catch(() => {});
  };

  const reveal = async () => {
    if (busy || open) return;
    busy = true;
    await turn(0, 90);
    open = true;
    paint();
    card.focus({ preventScroll: true });
    busy = false;
    await turn(-90, 0);
  };

  const rate = async (known: boolean) => {
    if (busy) return;
    busy = true;
    const w = queue[0]!;
    if (await round.answer(w.id, known)) {
      history.push({ word: w, review: app.progress.last_review! });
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

  const goBack = async () => {
    const step = history.at(-1);
    if (busy || !step) return;
    busy = true;
    if (await round.undo(step.word.id, step.review)) {
      history.pop();
      queue.unshift(step.word);
      open = true;
      paint();
      card.focus({ preventScroll: true });
    }
    busy = false;
  };

  paint();
  show(h('div', { class: 'study' },
    h('div', { class: 'title' }, h('h1', null, round.title), undo, again, h('button', { type: 'button', class: 'link', onClick: leave }, 'Beenden')),
    status, card,
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn no', onClick: () => void rate(false) }, h('kbd', null, '←'), 'Kann ich nicht'),
      h('button', { type: 'button', class: 'btn yes', onClick: () => void rate(true) }, 'Kann ich', h('kbd', null, '→'))),
    h('p', { class: 'keys muted' }, 'Leertaste dreht die Karte, ← und → bewerten, Z macht rückgängig.')), {
    keys: (key) => {
      if (key === ' ' || key === 'Enter') void reveal();
      else if (key === 'ArrowLeft') void rate(false);
      else if (key === 'ArrowRight') void rate(true);
      else if (key === 'z') void goBack();
      else return false;
      return true;
    },
  });
}

function leave(): void {
  if (location.hash === '#/' || !location.hash) dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = '#/';
}

function summary(title: string, words: Word[], known: Record<number, boolean>, weakAgain: () => void, allAgain?: () => void): void {
  const t = count(words, known);
  show(h('div', { class: 'study' },
    h('h1', null, title),
    h('p', { class: 'lead' }, t.nicht ? `Du kannst ${t.kann} von ${words.length} Karten.` : `Du kannst alle ${words.length} Karten.`),
    bar(t),
    h('div', { class: 'row' },
      t.nicht > 0 && h('button', { type: 'button', class: 'btn primary', onClick: weakAgain }, `${plural(t.nicht, 'Karte', 'Karten')} nochmals`),
      allAgain && h('button', { type: 'button', class: 'btn', onClick: allAgain }, 'Woche wiederholen'),
      h('button', { type: 'button', class: 'btn', onClick: leave }, 'Fertig')),
    weakList(words.filter((w) => known[w.id] === false))));
}
