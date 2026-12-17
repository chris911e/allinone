// Sample data for tests: the owner's old Excel tracker (HS26). The app no longer ships it (it starts empty);
// tests assert on these exact numbers (e.g. GED Vornote = 5.96, DB = 4.62), so don't tidy them.
import { DEFAULT_SETTINGS, PALETTE, SCHEMA_VERSION, createModule, createRow, createSemester, range } from '../../src/model.ts';
import type { CellValue, Module, Row, Semester, State } from '../../src/types.ts';

const marks = (done: number[] = [], missed: number[] = []) => {
  const cells: Record<number, CellValue> = {};
  for (const w of done) cells[w] = 'done';
  for (const w of missed) cells[w] = 'missed';
  return cells;
};
const check = (label: string, done?: number[], missed?: number[], activeWeeks?: number[]): Row => createRow({ label, type: 'check', cells: marks(done, missed), activeWeeks });
const grade = (label: string, cells: Record<number, number>, activeWeeks?: number[]): Row => createRow({ label, type: 'grade', cells, activeWeeks });
const evens = range(1, 7).map((i) => i * 2);

function ged(): Module {
  const kurztest = grade('Kurztest', { 2: 6, 4: 6, 6: 5.375, 8: 6, 10: 6, 12: 6, 14: 6 }, evens);
  return createModule({
    kuerzel: 'GED', color: PALETTE[0],
    rows: [
      check('Vorlesung', range(1, 12), [14]),
      check('Spick', range(1, 12), [14]),
      check('Übungen', [1, 3, 5, 7, 12, 13], [11, 14]),
      kurztest,
      check('Labor', evens, [], evens),
    ],
    vornote: { kind: 'bonus', rowId: kurztest.id, bonus: 6, divisor: 2 },
  });
}

function ads(): Module {
  return createModule({
    kuerzel: 'ADS', color: PALETTE[1],
    rows: [
      check('Vorlesung', range(1, 12), [13, 14]),
      check('Abgabe', range(1, 13)),
      check('Praktikum', range(1, 10), range(11, 14)),
    ],
    vornote: { kind: 'manual', value: 6 },
  });
}

function db(): Module {
  const bewertet = grade('Bewertet', { 4: 4, 7: 4.21, 12: 5.64 }, [4, 7, 12]);
  return createModule({
    kuerzel: 'DB', color: PALETTE[2],
    rows: [
      check('Vorlesung', range(1, 11), range(12, 14)),
      check('Spick', range(1, 11), range(12, 14)),
      check('Praktikum', range(2, 12), [13, 14]),
      bewertet,
    ],
    vornote: { kind: 'average', rowId: bewertet.id },
  });
}

function hm1(): Module {
  const bewertet = grade('Bewertet', { 5: 6, 9: 6, 12: 6 }, [5, 9, 12]);
  return createModule({
    kuerzel: 'HM1', color: PALETTE[3],
    rows: [
      check('Vorlesung', range(1, 12), [13, 14]),
      check('Spick', range(1, 12), [13, 14]),
      check('Praktikum', range(1, 12)),
      bewertet,
    ],
    vornote: { kind: 'average', rowId: bewertet.id },
  });
}

function sts(): Module {
  return createModule({
    kuerzel: 'STS', color: PALETTE[4],
    rows: [
      check('Vorlesung', range(1, 11), [12, 13]),
      check('Spick', range(1, 11), [12, 13]),
      check('Quiz', [1, 2, ...range(4, 9), 12, 13], [11]),
      check('Praktikum', range(2, 11), [12, 13]),
    ],
    vornote: { kind: 'manual', value: 5.71 },
  });
}

function ae(): Module {
  const missed = [6, 7, 8, 10, 11, 12, 13];
  return createModule({
    kuerzel: 'AE', color: PALETTE[5],
    rows: [
      check('Vorlesung', range(1, 3), missed),
      check('Handout', range(1, 3), missed),
      check('LNW', [4, 9]),
    ],
    vornote: { kind: 'none' },
  });
}

export function sampleSemester(): Semester {
  return createSemester({ name: 'HS26', startDate: '2026-09-14', weeks: 14, modules: [ged(), ads(), db(), hm1(), sts(), ae()] });
}

export function sampleState(): State {
  const sem = sampleSemester();
  return { schemaVersion: SCHEMA_VERSION, activeSemesterId: sem.id, settings: structuredClone(DEFAULT_SETTINGS), semesters: [sem], templates: [] };
}
