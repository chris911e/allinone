import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clock, filterQuestions, gradeOf, niceTicks, pickExam, shuffle, summarize, tally, type Filter } from '../src/logic.ts';
import type { Card, Day, Difficulty, Progress, Question } from '../src/types.ts';

const q = (id: number, topic = 'A', difficulty: Difficulty = 'einfach'): Question => ({ id, topic, difficulty, question: '?', answer: '!' });
const card = (over: Partial<Card>): Card => ({ box: 1, last: 2, seen: 1, is_due: false, star: false, note: '', ...over });
const progress = (cards: Record<number, Card>): Progress => ({ email: 'a@example.com', cards, today: 0, streak: 0, last_review: null, exams: [], cruise: {} });
const filter = (over: Partial<Filter> = {}): Filter => ({ topics: new Set(), difficulty: '', status: '', ...over });
const ids = (list: Question[]) => list.map((x) => x.id);

test('filter: all conditions must match, empty ones match everything', () => {
  const all = [q(1), q(2, 'B'), q(3, 'B', 'mittel'), q(4)];
  const p = progress({ 1: card({ last: 0 }), 2: card({ last: 2 }), 3: card({ last: 1 }), 4: card({ last: null, star: true }) });
  assert.deepEqual(ids(filterQuestions(all, p, filter())), [1, 2, 3, 4]);
  assert.deepEqual(ids(filterQuestions(all, p, filter({ topics: new Set(['B']), difficulty: 'mittel' }))), [3]);
  assert.deepEqual(ids(filterQuestions(all, p, filter({ status: 'nicht' }))), [1, 3]);
  assert.deepEqual(ids(filterQuestions(all, p, filter({ status: 'kann' }))), [2]);
  assert.deepEqual(ids(filterQuestions(all, p, filter({ status: 'neu' }))), [4]);
  assert.deepEqual(ids(filterQuestions(all, p, filter({ status: 'gemerkt' }))), [4]);
  assert.deepEqual(tally(all, p), { kann: 1, nicht: 2, neu: 1 });
});

test('exam: no duplicates, spread over topics, bounded by the catalogue', () => {
  const all = [...Array(20).keys()].map((i) => q(i, i < 17 ? 'A' : 'BCD'[i - 17]!));
  for (let run = 0; run < 50; run++) {
    const exam = pickExam(all, 6);
    assert.equal(new Set(ids(exam)).size, 6);
    assert.equal(new Set(exam.map((x) => x.topic)).size, 4);
  }
  assert.equal(pickExam([q(1), q(2)], 6).length, 2);
});

test('shuffle keeps all items and the input', () => {
  const input = [1, 2, 3, 4];
  assert.deepEqual(shuffle(input).sort(), [1, 2, 3, 4]);
  assert.deepEqual(input, [1, 2, 3, 4]);
});

test('grade and clock', () => {
  assert.equal(gradeOf(0, 6), 1);
  assert.equal(gradeOf(12, 6), 6);
  assert.equal(gradeOf(6, 6), 3.5);
  assert.equal(clock(600), '10:00');
  assert.equal(clock(59.2), '1:00');
  assert.equal(clock(-3), '0:00');
});

test('statistics: totals of a period, compared with the day before it', () => {
  const day = (known: number, answers: number, right: number): Day => ({ day: '2027-01-10', known, unknown: 0, answers, right });
  const all = [day(0, 0, 0), day(3, 5, 3), day(3, 0, 0), day(7, 6, 4)];
  const { days, ...last2 } = summarize(all, 2);
  assert.equal(days.length, 2);
  assert.deepEqual(last2, { known: 7, gained: 4, answers: 6, right: 4, learned: 1, span: 2 });
  assert.equal(summarize(all, 0).span, 3);
  assert.equal(summarize(all, 0).gained, 7);
  assert.equal(summarize(all, 30).answers, 11);
  assert.equal(summarize([], 30).known, 0);
});

test('axis: round whole numbers that cover the maximum', () => {
  assert.deepEqual(niceTicks(0), [0, 1]);
  assert.deepEqual(niceTicks(3), [0, 1, 2, 3]);
  assert.deepEqual(niceTicks(165), [0, 50, 100, 150, 200]);
  assert.deepEqual(niceTicks(40), [0, 10, 20, 30, 40]);
});
