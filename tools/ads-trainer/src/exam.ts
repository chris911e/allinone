// Exam: 6 random questions in 20 minutes. Answers come at the end, then you grade yourself.
import { app, save, show } from './app.ts';
import { h } from './dom.ts';
import { clock, gradeOf, pickExam, plural } from './logic.ts';
import { labels, prompt, solution } from './parts.ts';
import type { Question, Rating } from './types.ts';

const COUNT = 6;
const SECONDS = 20 * 60;
const RATINGS: [Rating, string, string][] = [[0, 'Nein', 'no'], [1, 'Teilweise', ''], [2, 'Ja', 'yes']];

export function exam(): void {
  const { exams } = app.progress;
  show(h('div', null,
    h('h1', null, 'Prüfung'),
    h('p', { class: 'lead' }, `${COUNT} zufällige Fragen, ${SECONDS / 60} Minuten. Antworte laut, wie in der echten Prüfung. Die Lösungen siehst du am Schluss.`),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn primary', onClick: () => run(pickExam(app.content.questions, COUNT)) }, 'Prüfung starten')),
    exams.length > 0 && [h('h2', null, 'Bisherige Prüfungen'), h('ul', { class: 'box list' }, exams.map((e) => h('li', null,
      h('span', null, new Date(e.at).toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'long' }), h('span', { class: 'muted' }, ` in ${clock(e.seconds)}`)),
      h('strong', null, gradeOf(e.points, e.count).toFixed(1)))))]));
}

const warn = (e: BeforeUnloadEvent) => e.preventDefault();

function run(questions: Question[]): void {
  const start = Date.now();
  const notes = questions.map(() => '');
  let index = 0;
  const step = h('h1');
  const time = h('span', { class: 'time' });
  const card = h('article', { class: 'box card' });
  const field = h('textarea', { rows: 3, 'aria-label': 'Stichworte', placeholder: 'Stichworte, falls du willst', onInput: () => { notes[index] = field.value; } });
  const button = h('button', { type: 'button', class: 'btn primary', onClick: () => next() });

  const elapsed = () => (Date.now() - start) / 1000;
  const finish = () => evaluate(questions, notes, Math.min(SECONDS, Math.round(elapsed())));
  const tick = () => {
    const left = SECONDS - elapsed();
    time.textContent = clock(left);
    time.classList.toggle('low', left <= 60);
    if (left <= 0) finish();
  };
  const next = () => {
    if (index + 1 === questions.length) { finish(); return; }
    index++;
    paint();
  };
  const paint = () => {
    const q = questions[index]!;
    step.textContent = `Frage ${index + 1} von ${questions.length}`;
    field.value = notes[index]!;
    card.replaceChildren(h('div', { class: 'box-head' }, labels(q)), prompt(q), h('div', { class: 'note' }, field));
    button.textContent = index + 1 === questions.length ? 'Abgeben' : 'Nächste Frage';
    window.scrollTo(0, 0);
  };

  paint();
  tick();
  const timer = setInterval(tick, 250);
  addEventListener('beforeunload', warn);
  show(h('div', { class: 'study' },
    h('div', { class: 'title' }, step, time, h('button', { type: 'button', class: 'link', onClick: () => { if (confirm('Prüfung abbrechen? Sie wird nicht gespeichert.')) exam(); } }, 'Abbrechen')),
    card, h('div', { class: 'row end' }, button)), {
    leave: () => { clearInterval(timer); removeEventListener('beforeunload', warn); },
  });
}

function evaluate(questions: Question[], notes: string[], seconds: number): void {
  const ratings = new Map<number, Rating>();
  const done = h('button', { type: 'button', class: 'btn primary', onClick: async () => {
    done.disabled = true;
    const results = questions.map((q) => ({ card: q.id, rating: ratings.get(q.id)! }));
    if (await save('exams', 'POST', { seconds, results })) result(questions, ratings, seconds);
    else done.disabled = false;
  } });
  const update = () => {
    const open = questions.length - ratings.size;
    done.disabled = open > 0;
    done.textContent = open ? `Noch ${plural(open, 'Frage', 'Fragen')} bewerten` : 'Note anzeigen';
  };
  update();
  addEventListener('beforeunload', warn);
  show(h('div', { class: 'study' },
    h('h1', null, 'Auswertung'),
    h('p', { class: 'lead' }, 'Vergleiche deine Antworten mit den Lösungen und bewerte dich ehrlich.'),
    questions.map((q, i) => h('article', { class: 'box card' },
      h('div', { class: 'box-head' }, labels(q)), prompt(q),
      notes[i]!.trim() && h('div', { class: 'note' }, h('h3', null, 'Deine Stichworte'), h('p', { class: 'mine' }, notes[i]!.trim())),
      solution(q),
      h('div', { class: 'box-foot', role: 'group', 'aria-label': 'Hattest du es richtig?' }, h('span', null, 'Hattest du es richtig?'), h('span', { class: 'spacer' }), RATINGS.map(([rating, label, tone]) => h('button', {
        type: 'button', class: `btn ${tone}`, 'aria-pressed': 'false',
        onClick: (e: Event) => {
          ratings.set(q.id, rating);
          const btn = e.currentTarget as HTMLElement;
          for (const el of btn.parentElement!.querySelectorAll('button')) el.setAttribute('aria-pressed', String(el === btn));
          update();
        },
      }, label))))),
    h('div', { class: 'row end' }, done)), { leave: () => removeEventListener('beforeunload', warn) });
}

function result(questions: Question[], ratings: Map<number, Rating>, seconds: number): void {
  const points = [...ratings.values()].reduce<number>((a, b) => a + b, 0);
  const grade = gradeOf(points, questions.length);
  const weak = questions.filter((q) => ratings.get(q.id)! < 2);
  show(h('div', { class: 'study' },
    h('h1', null, grade >= 4 ? 'Bestanden' : 'Nicht bestanden'),
    h('p', { class: 'grade' }, grade.toFixed(1)),
    h('p', { class: 'lead' }, `${points} von ${questions.length * 2} Punkten in ${clock(seconds)}. Die Note ist ein Richtwert nach deiner eigenen Bewertung.`),
    weak.length > 0 && h('p', { class: 'muted' }, `Nochmals anschauen: ${[...new Set(weak.map((q) => q.topic))].join(', ')}.`),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn primary', onClick: exam }, 'Fertig'))));
}
