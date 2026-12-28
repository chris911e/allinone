// Building blocks shared by the views: word, example with gaps, star, note, bar.
import { app, save } from './app.ts';
import { h, type Child } from './dom.ts';
import { figure } from './figures.ts';
import { cardOf, fitsGap, parseExample, type Tally } from './logic.ts';
import type { Week, Word } from './types.ts';

export const weekOf = (w: Word): Week => app.content.weeks.find((week) => week.id === w.week)!;
export const wordsOf = (week: Week): Word[] => app.content.cards.filter((w) => w.week === week.id);

/** Underlines the stressed syllables, as in the PDF. */
const stressed = (text: string): Child[] => text.split('_').map((part, i) => (i % 2 ? h('u', null, part) : part));

/** German side: what is asked. */
export const front = (w: Word): HTMLElement => h('div', { class: 'front' }, w.figure && figure(w.figure), h('p', null, w.de));

/** English side: word, related words, remark. */
export const back = (w: Word): HTMLElement => h('div', { class: 'back' },
  h('div', { class: 'word', lang: 'en' }, w.en.split('\n').map((line, i) => h('p', null, stressed(line), i === 0 && w.pos && h('span', { class: 'pos' }, w.pos)))),
  w.related.length > 0 && h('ul', { class: 'related' }, w.related.map((r) => h('li', r.startsWith('NOT:') ? { class: 'not' } : null, stressed(r)))),
  w.note && h('p', { class: 'muted remark' }, w.note));

/** The example sentences with the right words filled in. */
export const examples = (w: Word): HTMLElement[] => w.examples.map((text) =>
  h('p', { class: 'example', lang: 'en' }, parseExample(text).map((part) => (typeof part === 'string' ? part : h('strong', null, part[0])))));

/** Fill in the example sentences. `done` saves the result; the solution is only shown once that worked. */
export function useField(w: Word, done: (right: boolean) => Promise<boolean>): HTMLElement {
  const gaps: { gap: string[]; input: HTMLInputElement }[] = [];
  const sentences = w.examples.map((text) => h('p', { class: 'example', lang: 'en' }, parseExample(text).map((part) => {
    if (typeof part === 'string') return part;
    const input = h('input', {
      type: 'text', class: 'gap', 'aria-label': `Lücke ${gaps.length + 1}`, style: `width:${Math.max(6, part[0]!.length + 2)}ch`,
      autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    });
    gaps.push({ gap: part, input });
    return input;
  })));
  const buttons = h('div', { class: 'row' },
    h('button', { type: 'submit', class: 'btn' }, 'Prüfen'),
    h('button', { type: 'button', class: 'link', onClick: () => void check(true) }, 'Lösung zeigen'));
  const verdict = h('p', { class: 'verdict', role: 'status' });
  let busy = false;

  const check = async (giveUp: boolean) => {
    if (busy) return;
    const empty = gaps.find(({ input }) => !input.value.trim());
    if (!giveUp && empty) { empty.input.focus(); return; }
    busy = true;
    const right = !giveUp && gaps.every(({ gap, input }) => fitsGap(gap, input.value));
    if (await done(right)) {
      for (const { gap, input } of gaps) {
        const given = input.value.trim();
        const ok = fitsGap(gap, given);
        input.replaceWith(...(ok || !given ? [] : [h('s', null, given), ' ']), h('strong', { class: ok ? 'yes' : 'no' }, ok ? given : gap[0]));
      }
      buttons.remove();
      verdict.textContent = right ? 'Richtig' : giveUp ? 'Lösung' : 'Nicht ganz';
      verdict.classList.add(right ? 'yes' : 'no');
    }
    busy = false;
  };
  return h('form', { class: 'use', onSubmit: (e: Event) => { e.preventDefault(); void check(false); } },
    h('h3', null, 'Anwendung'), h('p', { class: 'muted hint' }, 'Setze die passende Form ein.'), sentences, buttons, verdict);
}

export function starButton(id: number): HTMLElement {
  const btn = h('button', {
    type: 'button', class: 'link star',
    onClick: async () => { await save(`cards/${id}`, 'PATCH', { star: !cardOf(app.progress, id).star }); paint(); },
  });
  const paint = () => {
    const on = cardOf(app.progress, id).star;
    btn.textContent = on ? '★ Gemerkt' : '☆ Merken';
    btn.setAttribute('aria-pressed', String(on));
  };
  paint();
  return btn;
}

/** Own note: a link until there is one. */
export function noteField(id: number): HTMLElement {
  const { note } = cardOf(app.progress, id);
  const field = h('textarea', {
    rows: 2, maxlength: 5000, 'aria-label': 'Eigene Notiz', placeholder: 'Eselsbrücke, Stichworte …', value: note,
    onChange: () => { void save(`cards/${id}`, 'PATCH', { note: field.value.trim() }); },
  });
  const box = h('div', { class: 'note' });
  const open = () => box.replaceChildren(h('h3', null, 'Eigene Notiz'), field);
  if (note) open();
  else box.append(h('button', { type: 'button', class: 'link', onClick: () => { open(); field.focus(); } }, 'Notiz hinzufügen'));
  return box;
}

export const bar = (t: Tally): HTMLElement => h('span', { class: 'bar', 'aria-hidden': 'true' },
  (['kann', 'nicht', 'neu'] as const).map((k) => t[k] > 0 && h('i', { class: k, style: `flex-grow:${t[k]}` })));

export const legend = (t: Tally, extra?: Child): HTMLElement => h('p', { class: 'legend' },
  h('span', { class: 'kann' }, `${t.kann} kann ich`),
  h('span', { class: 'nicht' }, `${t.nicht} kann ich nicht`),
  h('span', { class: 'neu' }, `${t.neu} neu`), extra);

/** Words to look at again, at the end of a round. */
export const weakList = (words: Word[]): Child => words.length > 0 && [
  h('h2', null, 'Kannst du noch nicht'),
  h('ul', { class: 'box list' }, words.map((w) => h('li', null, h('span', null, w.de), h('strong', { lang: 'en' }, w.en.split('\n')[0]!.replaceAll('_', '')))))];
