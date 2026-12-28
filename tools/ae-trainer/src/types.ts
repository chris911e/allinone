// Shapes of the API (server/src/ae_trainer/app.py and content.py).
export type Figure =
  | 'bar-chart' | 'line-graph' | 'table' | 'pie-chart' | 'map' | 'organizational-chart' | 'flowchart' | 'technical-drawing' | 'scatter-diagram'
  | 'solid-line' | 'broken-line' | 'dotted-line' | 'y-axis' | 'x-axis' | 'curved-line' | 'fluctuating-line' | 'undulating-line';

/** card = flashcard, type = typed, choice = multiple choice, use = gap in the example sentence */
export type Kind = 'card' | 'type' | 'choice' | 'use';

export interface Week { id: string; label: string; title: string }

export interface Word {
  id: number;
  week: string;
  de: string;
  /** One spelling per line, stressed syllables between underscores. */
  en: string;
  pos?: string;
  accept: string[];
  related: string[];
  /** Gaps in braces, alternatives separated by |. */
  examples: string[];
  note?: string;
  figure?: Figure;
}

export interface Content { weeks: Week[]; cards: Word[] }

export interface Card {
  box: number;
  known: boolean | null;
  used: boolean | null;
  seen: number;
  is_due: boolean;
  star: boolean;
  note: string;
}

export interface Quiz { id: number; at: string; weeks: string[]; total: number; answered: number; correct: number }

export interface Progress {
  email: string;
  cards: Record<number, Card>;
  today: number;
  streak: number;
  last_review: number | null;
  /** Newest first. */
  quizzes: Quiz[];
  /** Current run through each week: answered cards, and whether they were known. */
  run: Record<number, boolean>;
  /** How often a week was repeated. */
  repeats: Record<string, number>;
}

/** One day of the statistics: how many cards were known at its end, and the answers given on it. */
export interface Day { day: string; known: number; unknown: number; answers: number; right: number }
