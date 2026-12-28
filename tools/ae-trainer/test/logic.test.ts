import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildQuiz, choices, fitsGap, headword, isRight, normalize, parseExample, runOrder, shuffle, tally, type Setup } from '../src/logic.ts';
import type { Card, Progress, Word } from '../src/types.ts';

const w = (id: number, over: Partial<Word> = {}): Word => ({ id, week: 'sw1', de: `de${id}`, en: `en${id}`, accept: [], related: [], examples: ['A {gap}.'], ...over });
const card = (over: Partial<Card>): Card => ({ box: 1, known: null, used: null, seen: 1, is_due: false, star: false, note: '', ...over });
const progress = (cards: Record<number, Card> = {}): Progress => ({ email: 'a@example.com', cards, today: 0, streak: 0, last_review: null, quizzes: [], run: {}, repeats: {} });
const setup = (over: Partial<Setup> = {}): Setup => ({ weeks: new Set(['sw1']), kinds: new Set(['type', 'choice', 'use']), scope: '', count: 0, ...over });

test('typed answers: only the words themselves count', () => {
  const ascertain = w(1, { en: 'to ascer_tain_ sth' });
  for (const a of ['to ascertain sth', 'ascertain', ' Ascertain something ', 'to ascertain sth.']) assert.ok(isRight(ascertain, a), a);
  for (const a of ['', 'to', 'sth', 'ascertained', 'ascertian']) assert.ok(!isRight(ascertain, a), a);
  const analyse = w(2, { en: 'to _a_nalyse sth (BrE)\nto _a_nalyze sth (AmE)' });
  assert.ok(isRight(analyse, 'analyse') && isRight(analyse, 'analyze'));
  assert.equal(headword(analyse), 'to analyse sth');
  assert.ok(isRight(w(3, { en: 'ap_pro_priate for sth', accept: ['appropriate'] }), 'appropriate'));
  assert.ok(isRight(w(4, { en: 'to scale sth up' }), 'scale up'));
  assert.ok(isRight(w(5, { en: 'the _state_ of the _art_' }), 'state-of-the-art'));
});

test('gaps: the exact form counts, alternatives are allowed', () => {
  assert.deepEqual(parseExample('{Trace} a claim {to|back to} it.'), [['Trace'], ' a claim ', ['to', 'back to'], ' it.']);
  assert.ok(fitsGap(['synthesize', 'synthesise'], ' Synthesise '));
  assert.ok(fitsGap(['cherry-picked'], 'cherry picked'));
  assert.ok(!fitsGap(['employed'], 'employ'));
  assert.ok(!fitsGap(['to'], ''));
});

test('a week is in order first and shuffled when repeated', () => {
  const words = [1, 2, 3, 4].map((id) => w(id));
  assert.deepEqual(runOrder(words, 0), words);
  const mixed = runOrder(words, 1, () => 0);
  assert.notDeepEqual(mixed, words);
  assert.deepEqual(mixed.map((x) => x.id).sort(), [1, 2, 3, 4]);
  assert.deepEqual(shuffle(words).length, 4);
});

test('quiz: only chosen weeks, kinds and words', () => {
  const words = [w(1), w(2, { week: 'sw2' }), w(3, { examples: [] }), w(4)];
  const p = progress({ 1: card({ known: true, used: false }), 4: card({ known: false, used: true, star: true }) });
  const ids = (s: Setup) => buildQuiz(words, p, s).map((i) => `${i.word.id}${i.kind}`).sort();
  assert.deepEqual(ids(setup({ kinds: new Set(['type']) })), ['1type', '3type', '4type']);
  assert.deepEqual(ids(setup({ kinds: new Set(['use']) })), ['1use', '4use']);
  assert.deepEqual(ids(setup({ kinds: new Set(['type', 'use']), scope: 'offen' })), ['1use', '3type', '4type']);
  assert.deepEqual(ids(setup({ kinds: new Set(['choice']), scope: 'gemerkt' })), ['4choice']);
  assert.equal(buildQuiz(words, p, setup({ weeks: new Set(['sw1', 'sw2']), count: 2 })).length, 2);
  assert.deepEqual(ids(setup({ weeks: new Set() })), []);
});

test('choices: four different ones, no second right answer', () => {
  const words = [w(1, { de: 'etw. erwerben, erhalten' }), w(2, { de: 'etw. erhalten, erlangen' }), w(3), w(4), w(5, { week: 'sw2' }), w(6, { en: 'en1' }), w(7)];
  for (let run = 0; run < 50; run++) {
    assert.deepEqual(choices(words[0]!, words).map((x) => x.id).sort(), [1, 3, 4, 7]);
  }
});

test('tally', () => {
  assert.deepEqual(tally([w(1), w(2), w(3)], progress({ 1: card({ known: true }), 2: card({ known: false }) })), { kann: 1, nicht: 1, neu: 1 });
});

test('no word in the vocabulary boils down to nothing', () => {
  const toml = readFileSync(new URL('../server/src/ae_trainer/vocabulary.toml', import.meta.url), 'utf8');
  const words = [...toml.matchAll(/^en = (".*")$/gm)].map((m) => JSON.parse(m[1]!) as string);
  assert.equal(words.length, 124);
  for (const en of words.flatMap((x) => x.split('\n'))) assert.ok(normalize(en).length > 2, en);
});
