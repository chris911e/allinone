// Quiz: choose weeks and kinds of questions, then answers are checked automatically.
import { app, save, show } from './app.ts';
import { h, type Child } from './dom.ts';
import { buildQuiz, choices, headword, isRight, plural, shuffle, type Item, type QuizKind, type Setup } from './logic.ts';
import { back, bar, examples, front, starButton, useField, weakList, weekOf, wordsOf } from './parts.ts';

// Kept while the page is open, so the choice survives a round.
const setup: Setup = { weeks: new Set(), kinds: new Set(['type', 'choice', 'use']), scope: '', count: 20 };

const KINDS: [QuizKind, string, string][] = [
  ['type', 'Eintippen', 'Deutsch lesen, Englisch schreiben'],
  ['choice', 'Auswählen', 'Eine von vier Antworten'],
  ['use', 'Anwendung', 'Lücken im Beispielsatz füllen'],
];
const SCOPES = [['', 'Alle Wörter'], ['offen', 'Nur was ich noch nicht kann'], ['gemerkt', 'Nur gemerkte']] as const;
const COUNTS = [['10', '10 Fragen'], ['20', '20 Fragen'], ['50', '50 Fragen'], ['0', 'Alle Fragen']] as const;

export function quizSetup(): void {
  const { weeks, cards } = app.content;
  const start = h('button', { type: 'button', class: 'btn primary', onClick: () => void begin(buildQuiz(cards, app.progress, setup)) });
  const update = () => {
    const n = buildQuiz(cards, app.progress, setup).length;
    start.disabled = !n;
    start.textContent = n ? `Quiz mit ${plural(n, 'Frage', 'Fragen')} starten` : !setup.weeks.size ? 'Wähle eine Semesterwoche' : !setup.kinds.size ? 'Wähle eine Frageart' : 'Keine passenden Fragen';
  };
  const check = <T>(set: Set<T>, value: T, ...text: Child[]) => h('label', null,
    h('input', { type: 'checkbox', checked: set.has(value), onChange: (e: Event) => { if ((e.target as HTMLInputElement).checked) set.add(value); else set.delete(value); update(); } }), text);
  const select = (label: string, options: readonly (readonly [string, string])[], value: string, set: (v: string) => void) =>
    h('select', { 'aria-label': label, onChange: (e: Event) => { set((e.target as HTMLSelectElement).value); update(); } },
      options.map(([v, text]) => h('option', { value: v, selected: v === value }, text)));

  const weekList = h('div', { class: 'box topics' });
  const drawWeeks = () => weekList.replaceChildren(...weeks.map((week) => check(setup.weeks, week.id,
    h('span', { class: 'week' }, week.label), h('span', { class: 'topic' }, week.title), h('span', { class: 'count' }, wordsOf(week).length))));
  const all = (on: boolean) => h('button', { type: 'button', class: 'link', onClick: () => {
    setup.weeks = new Set(on ? weeks.map((w) => w.id) : []);
    drawWeeks();
    update();
  } }, on ? 'Alle' : 'Keine');
  drawWeeks();
  update();

  const past = app.progress.quizzes.filter((q) => q.answered > 0);
  const labels = (ids: string[]) => ids.length === weeks.length ? 'Alle Wochen' : [...new Set(weeks.filter((w) => ids.includes(w.id)).map((w) => w.label))].join(', ');
  show(h('div', null,
    h('h1', null, 'Quiz'),
    h('div', { class: 'subhead' }, h('h2', null, 'Semesterwochen'), h('span', { class: 'spacer' }), all(true), all(false)),
    weekList,
    h('h2', null, 'Fragearten'),
    h('div', { class: 'box topics' }, KINDS.map(([kind, name, text]) => check(setup.kinds, kind, h('span', { class: 'topic' }, name, h('span', { class: 'muted sub' }, text))))),
    h('div', { class: 'row' },
      select('Wörter', SCOPES, setup.scope, (v) => { setup.scope = v as Setup['scope']; }),
      select('Anzahl', COUNTS, String(setup.count), (v) => { setup.count = Number(v); }),
      h('span', { class: 'spacer' }), start),
    past.length > 0 && [h('h2', null, 'Bisherige Quiz'), h('ul', { class: 'box list' }, past.slice(0, 20).map((q) => h('li', null,
      h('span', null, labels(q.weeks), h('span', { class: 'muted sub' }, new Date(q.at).toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'long' }), q.answered < q.total && `, nach ${q.answered} von ${q.total} Fragen beendet`)),
      h('strong', null, `${q.correct}/${q.answered}`))))]));
}

async function begin(items: Item[]): Promise<void> {
  const weeks = [...new Set(items.map((i) => i.word.week))];
  if (await save('quizzes', 'POST', { weeks, total: items.length })) run(items, app.progress.quizzes[0]!.id);
}

function run(items: Item[], quiz: number): void {
  const results: boolean[] = [];
  let answered = false;
  let busy = false;
  let pick: ((n: number) => void) | null = null;

  const status = h('div', { class: 'status' });
  const card = h('article', { class: 'box card', tabindex: -1 });
  const next = h('button', { type: 'button', class: 'btn primary', onClick: () => advance() });

  const paintStatus = () => {
    const kann = results.filter(Boolean).length;
    const nicht = results.length - kann;
    status.replaceChildren(
      h('p', { class: 'legend' }, h('span', { class: 'nicht' }, `${nicht} falsch`), h('span', { class: 'plain' }, `Frage ${Math.min(items.length, results.length + (answered ? 0 : 1))} von ${items.length}`), h('span', { class: 'kann' }, `${kann} richtig`)),
      bar({ kann, nicht, neu: items.length - results.length }));
  };

  /** Save first, so nothing is shown that isn't stored. */
  const answer = async ({ word, kind }: Item, correct: boolean): Promise<boolean> => {
    if (busy || answered) return false;
    busy = true;
    const ok = await save('reviews', 'POST', { card: word.id, kind, correct, quiz });
    busy = false;
    if (!ok || !card.isConnected) return false;
    results.push(correct);
    answered = true;
    paintStatus();
    next.hidden = false;
    next.textContent = results.length === items.length ? 'Ergebnis' : 'Weiter';
    queueMicrotask(() => next.focus({ preventScroll: true }));
    return true;
  };

  /** Shown after an answer. Typed ones can be right although the PDF has another word. */
  const verdict = (correct: boolean, given?: string): HTMLElement => {
    const review = app.progress.last_review!;
    const box = h('div', { class: 'result', role: 'status' });
    const draw = (right: boolean) => box.replaceChildren(
      h('strong', { class: right ? 'yes' : 'no' }, right ? 'Richtig' : 'Falsch'),
      ...(!right && given ? [h('span', { class: 'muted' }, 'Deine Antwort: ', h('span', { lang: 'en' }, given)), h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'link', onClick: async () => {
          if (!await save(`reviews/${review}`, 'PATCH', { correct: true })) return;
          results[results.length - 1] = true;
          draw(true);
          paintStatus();
          next.focus({ preventScroll: true });
        } }, 'War doch richtig')] : []));
    draw(correct);
    return box;
  };

  const solution = (item: Item) => [back(item.word), item.word.examples.length > 0 && h('div', { class: 'use' }, h('h3', null, 'Beispiel'), examples(item.word))].filter((n) => n !== false);

  const typed = (item: Item): HTMLElement => {
    const field = h('input', { type: 'text', class: 'answer', lang: 'en', 'aria-label': 'Englisch', placeholder: 'Englisch', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    const submit = async (given: string) => {
      const correct = isRight(item.word, given);
      if (await answer(item, correct)) form.replaceWith(verdict(correct, given), ...solution(item));
    };
    const form = h('form', { class: 'use', onSubmit: (e: Event) => { e.preventDefault(); if (field.value.trim()) void submit(field.value.trim()); } },
      field, h('div', { class: 'row' }, h('button', { type: 'submit', class: 'btn' }, 'Prüfen'), h('button', { type: 'button', class: 'link', onClick: () => void submit('') }, 'Weiss ich nicht')));
    return form;
  };

  const choice = (item: Item): HTMLElement => {
    const options = choices(item.word, app.content.cards);
    const buttons = options.map((o, i) => h('button', { type: 'button', class: 'btn', lang: 'en', onClick: () => void choose(i) }, h('kbd', null, i + 1), headword(o)));
    const choose = async (i: number) => {
      if (!options[i] || !await answer(item, options[i] === item.word)) return;
      buttons.forEach((b, n) => {
        b.disabled = true;
        if (options[n] === item.word) b.classList.add('yes', 'picked');
        else if (n === i) b.classList.add('no', 'picked');
      });
      list.after(verdict(options[i] === item.word), ...solution(item));
    };
    pick = (n) => void choose(n - 1);
    const list = h('div', { class: 'options' }, buttons);
    return list;
  };

  const paint = () => {
    const item = items[results.length]!;
    answered = false;
    pick = null;
    next.hidden = true;
    paintStatus();
    const task = item.kind === 'type' ? typed(item) : item.kind === 'choice' ? choice(item) : useField(item.word, async (right) => {
      const ok = await answer(item, right);
      if (ok) card.append(back(item.word));
      return ok;
    });
    card.replaceChildren(
      h('div', { class: 'box-head' }, h('span', { class: 'label' }, weekOf(item.word).label), h('span', { class: 'muted' }, KINDS.find(([k]) => k === item.kind)![1]), h('span', { class: 'spacer' }), starButton(item.word.id)),
      front(item.word), task);
    window.scrollTo(0, 0);
    (card.querySelector<HTMLElement>('input') ?? card).focus({ preventScroll: true });
  };

  const advance = () => {
    if (!answered) return;
    if (results.length === items.length) finish(items, results);
    else paint();
  };

  show(h('div', { class: 'study' },
    h('div', { class: 'title' }, h('h1', null, 'Quiz'), h('button', { type: 'button', class: 'link', onClick: quizSetup }, 'Beenden')),
    status, card, h('div', { class: 'row end' }, next)), {
    keys: (key) => {
      if (answered && (key === 'Enter' || key === ' ')) advance();
      else if (!answered && pick && /^[1-4]$/.test(key)) pick(Number(key));
      else return false;
      return true;
    },
  });
  paint();
}

function finish(items: Item[], results: boolean[]): void {
  const right = results.filter(Boolean).length;
  const wrong = items.filter((_, i) => !results[i]);
  show(h('div', { class: 'study' },
    h('h1', null, wrong.length ? 'Geschafft' : 'Alles richtig'),
    h('p', { class: 'score' }, `${Math.round((right / items.length) * 100)} %`),
    h('p', { class: 'lead' }, `${right} von ${plural(items.length, 'Frage', 'Fragen')} richtig.`),
    bar({ kann: right, nicht: wrong.length, neu: 0 }),
    h('div', { class: 'row' },
      wrong.length > 0 && h('button', { type: 'button', class: 'btn primary', onClick: () => void begin(shuffle(wrong)) }, `${plural(wrong.length, 'Frage', 'Fragen')} nochmals`),
      h('button', { type: 'button', class: 'btn', onClick: quizSetup }, 'Neues Quiz')),
    weakList(wrong.map((i) => i.word))));
}
