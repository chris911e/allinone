import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clock, filterQuestions, gradeOf, pickExam, shuffle, tally, type Filter } from '../src/logic.ts';
import type { Card, Difficulty, Progress, Question } from '../src/types.ts';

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
