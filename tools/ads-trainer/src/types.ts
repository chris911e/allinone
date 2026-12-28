// Shapes of the API (server/src/ads_trainer/app.py and content.py).
export const DIFFICULTIES = ['einfach', 'mittel', 'schwierig', 'sehr schwierig'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

/** 0 = nicht gewusst, 1 = teilweise, 2 = gewusst */
export type Rating = 0 | 1 | 2;

export interface Question {
  id: number;
  topic: string;
  difficulty: Difficulty;
  question: string;
  code?: string;
  figure?: string;
  answer: string;
  more?: string;
  example?: string;
  example_figure?: string;
  fix?: string;
}

export interface Figure {
  directed: boolean;
  nodes: Record<string, [number, number]>;
  edges: ([string, string] | [string, string, string])[];
}

export interface Content {
  topics: string[];
  questions: Question[];
  figures: Record<string, Figure>;
}

export interface Card {
  box: number;
  last: Rating | null;
  seen: number;
  is_due: boolean;
  star: boolean;
  note: string;
}

export interface Exam { id: number; at: string; seconds: number; count: number; points: number }

export interface Progress {
  email: string;
  cards: Record<number, Card>;
  today: number;
  streak: number;
  last_review: number | null;
  exams: Exam[];
  /** Run through all questions: answered cards, and whether they were known. */
  cruise: Record<number, boolean>;
}

export interface Result { card: number; rating: Rating }

/** One day of the statistics: how many cards were known at its end, and the answers given on it. */
export interface Day { day: string; known: number; unknown: number; answers: number; right: number }
