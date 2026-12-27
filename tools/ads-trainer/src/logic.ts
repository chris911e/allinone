// Pure logic, no DOM: filtering, exam selection, grading.
import type { Card, Difficulty, Progress, Question } from './types.ts';

export type Status = 'neu' | 'nicht' | 'kann';
export interface Filter { topics: Set<string>; difficulty: Difficulty | ''; status: Status | 'gemerkt' | '' }

const EMPTY: Card = { box: 0, last: null, seen: 0, is_due: false, star: false, note: '' };
export const cardOf = (p: Progress, id: number): Card => p.cards[id] ?? EMPTY;

/** "Teilweise" (only possible in an exam) counts as not known yet. */
export const statusOf = (card: Card): Status => (card.last === null ? 'neu' : card.last === 2 ? 'kann' : 'nicht');

export interface Tally { kann: number; nicht: number; neu: number }
export function tally(questions: Question[], progress: Progress): Tally {
  const t: Tally = { kann: 0, nicht: 0, neu: 0 };
  for (const q of questions) t[statusOf(cardOf(progress, q.id))]++;
  return t;
}

/** All conditions must match; an empty one matches everything. */
export function filterQuestions(questions: Question[], progress: Progress, f: Filter): Question[] {
  return questions.filter((q) => {
    const card = cardOf(progress, q.id);
    return (!f.topics.size || f.topics.has(q.topic))
      && (!f.difficulty || f.difficulty === q.difficulty)
      && (!f.status || (f.status === 'gemerkt' ? card.star : f.status === statusOf(card)));
  });
}

export function shuffle<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Random exam questions, each from a different topic as long as there are enough topics. */
export function pickExam(questions: Question[], count: number, random?: () => number): Question[] {
  const byTopic = new Map<string, Question[]>();
  for (const q of shuffle(questions, random)) byTopic.set(q.topic, [...(byTopic.get(q.topic) ?? []), q]);
  const picked: Question[] = [];
  for (let round = 0; picked.length < Math.min(count, questions.length); round++) {
    for (const list of byTopic.values()) if (list[round]) picked.push(list[round]!);
  }
  return picked.slice(0, count);
}

/** Linear Swiss grade: no points = 1, all points = 6. */
export const gradeOf = (points: number, count: number): number => Math.round((1 + (5 * points) / (2 * count)) * 10) / 10;

export function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
