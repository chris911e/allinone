// Pure logic, no DOM: checking answers, building quizzes, counting.
import type { Card, Day, Kind, Progress, Word } from './types.ts';

const EMPTY: Card = { box: 0, known: null, used: null, seen: 0, is_due: false, star: false, note: '' };
export const cardOf = (p: Progress, id: number): Card => p.cards[id] ?? EMPTY;

export type Status = 'neu' | 'nicht' | 'kann';
export const statusOf = (card: Card): Status => (card.known === null ? 'neu' : card.known ? 'kann' : 'nicht');

export interface Tally { kann: number; nicht: number; neu: number }
export function tally(words: Word[], progress: Progress): Tally {
  const t: Tally = { kann: 0, nicht: 0, neu: 0 };
  for (const w of words) t[statusOf(cardOf(progress, w.id))]++;
  return t;
}

export function shuffle<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** The first time through a week in the order of the PDF, every repetition shuffled. */
export const runOrder = (words: Word[], repeats: number, random?: () => number): Word[] => (repeats ? shuffle(words, random) : [...words]);

// ---------- answers ----------

/** Text without the marks for stressed syllables. */
export const plain = (text: string): string => text.replaceAll('_', '');

/** The English word on one line, without BrE/AmE variants. */
export const headword = (w: Word): string => plain(w.en).split('\n')[0]!.replace(' (BrE)', '');

/** Compares the words only: case, brackets, punctuation, hyphens, sth/sb and a leading to/a/the don't matter. */
export function normalize(text: string): string {
  return plain(text).toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^\p{L}\p{N}%]+/gu, ' ')
    .replace(/\b(sth|sb|something|somebody|someone)\b/g, ' ')
    .replace(/\s+/g, ' ').trim()
    .replace(/^(to|an?|the) /, '');
}

export function isRight(w: Word, answer: string): boolean {
  const given = normalize(answer);
  return given !== '' && [...w.en.split('\n'), ...w.accept].some((a) => normalize(a) === given);
}

/** An example as text and gaps; a gap is the list of accepted words, the first one is shown. */
export const parseExample = (text: string): (string | string[])[] =>
  text.split(/[{}]/).map((part, i) => (i % 2 ? part.split('|') : part)).filter((part) => part.length > 0);

const word = (text: string): string => text.trim().toLowerCase().replace(/[-‐‑–\s]+/g, ' ');
/** In a sentence the exact form counts. */
export const fitsGap = (gap: string[], answer: string): boolean => gap.some((g) => word(g) === word(answer));

// ---------- quiz ----------

export type QuizKind = Exclude<Kind, 'card'>;
export interface Setup {
  weeks: Set<string>;
  kinds: Set<QuizKind>;
  /** '' = all, offen = not known yet, gemerkt = starred */
  scope: '' | 'offen' | 'gemerkt';
  /** 0 = all */
  count: number;
}
export interface Item { word: Word; kind: QuizKind }

/** Every word at most once, with a random kind out of the chosen ones that fit it. */
export function buildQuiz(words: Word[], progress: Progress, setup: Setup, random: () => number = Math.random): Item[] {
  const items: Item[] = [];
  for (const w of shuffle(words, random)) {
    const card = cardOf(progress, w.id);
    if (!setup.weeks.has(w.week) || (setup.scope === 'gemerkt' && !card.star)) continue;
    const kinds = [...setup.kinds].filter((kind) =>
      (kind !== 'use' || w.examples.length > 0) && (setup.scope !== 'offen' || (kind === 'use' ? card.used : card.known) !== true));
    if (kinds.length) items.push({ word: w, kind: kinds[Math.floor(random() * kinds.length)]! });
  }
  return setup.count ? items.slice(0, setup.count) : items;
}

const meanings = (w: Word): string[] => w.de.toLowerCase().split(/[,;]/).map((m) => m.replace(/\b(etw|jdn|jdm)\b\.?\/?/g, '').trim());

/** Four options. Wrong ones never fit the German, and come from the same week and word class if possible. */
export function choices(w: Word, words: Word[], random?: () => number): Word[] {
  const mine = meanings(w);
  const closeness = (o: Word) => Number(o.week === w.week) * 2 + Number(o.pos === w.pos);
  const wrong = shuffle(words, random)
    .filter((o) => o.id !== w.id && normalize(o.en) !== normalize(w.en) && !meanings(o).some((m) => mine.includes(m)))
    .sort((a, b) => closeness(b) - closeness(a));
  return shuffle([w, ...wrong.slice(0, 3)], random);
}

export const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

// ---------- statistics ----------

export interface Summary { days: Day[]; known: number; gained: number; answers: number; right: number; learned: number; span: number }

/** The last `count` days (0 = all) and their totals. `gained` compares with the day before; `span` leaves out the empty first entry. */
export function summarize(all: Day[], count: number): Summary {
  const days = count ? all.slice(-count) : all;
  const sum = (pick: (d: Day) => number) => days.reduce((total, d) => total + pick(d), 0);
  const known = days.at(-1)?.known ?? 0;
  return {
    days, known, gained: known - (all[all.length - days.length - 1]?.known ?? 0),
    answers: sum((d) => d.answers), right: sum((d) => d.right), learned: sum((d) => Number(d.answers > 0)),
    span: Math.max(0, Math.min(days.length, all.length - 1)),
  };
}

/** Round axis values from 0 up to at least `max`, whole numbers only. */
export function niceTicks(max: number): number[] {
  const rough = Math.max(max, 1) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].map((n) => n * power).find((n) => n >= rough)!);
  return Array.from({ length: Math.ceil(Math.max(max, 1) / step) + 1 }, (_, i) => i * step);
}
