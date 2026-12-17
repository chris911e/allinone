// Domain and app types (schemaVersion 1). Types only: this file compiles to nothing at runtime.
import type { Store } from './store.ts';
import type { Sync } from './sync.ts';

export type CheckValue = 'done' | 'missed';
/** A filled cell: ✓ / ✗ in check rows, a grade in grade rows. Empty cells have no key. */
export type CellValue = CheckValue | number;
export type RowType = 'check' | 'grade';
export type Rounding = 'none' | '0.1' | '0.5';
export type Theme = 'system' | 'light' | 'dark';
export type AmpelClass = 'good' | 'ok' | 'bad';

export interface Row {
  id: string;
  label: string;
  type: RowType;
  cells: Record<number, CellValue>;
  activeWeeks?: number[];
}

export interface WeightedPart { rowId: string; weight: number }

/**
 * Vornote rule. Every variant lists the other variants' fields as `?: undefined`, so code may
 * read e.g. `rule.rowId` without narrowing first and gets `string | undefined`.
 */
interface RuleFields { value?: undefined; rowId?: undefined; bonus?: undefined; divisor?: undefined; parts?: undefined }
export type VornoteRule =
  | (RuleFields & { kind: 'none' })
  | (Omit<RuleFields, 'value'> & { kind: 'manual'; value: number | null })
  | (Omit<RuleFields, 'rowId'> & { kind: 'average'; rowId: string })
  | (Omit<RuleFields, 'rowId' | 'bonus' | 'divisor'> & { kind: 'bonus'; rowId: string; bonus: number; divisor: number })
  | (Omit<RuleFields, 'parts'> & { kind: 'weighted'; parts: WeightedPart[] });
export type RuleKind = VornoteRule['kind'];

export interface Pruefung { gewichtVornote: number | null; note: number | null }

export interface Module {
  id: string;
  kuerzel: string;
  name: string;
  ects: number | null;
  color: string;
  rows: Row[];
  vornote: VornoteRule;
  pruefung: Pruefung;
  archived: boolean;
  collapsed: boolean;
}

export interface Semester {
  id: string;
  name: string;
  /** 'YYYY-MM-DD' */
  startDate: string;
  weeks: number;
  archived: boolean;
  modules: Module[];
}

export interface Thresholds { good: number; ok: number }

export interface Settings {
  rounding: Rounding;
  theme: Theme;
  thresholds: Thresholds;
}

/** Row structure as stored in templates (no id, no cells). */
export interface TemplateRow { label: string; type: RowType; activeWeeks?: number[] }

/**
 * Rule as stored in a template: row references are indices (`rowIndex`, `parts[].rowIndex`)
 * instead of ids. Kept loose because imported templates are not validated beyond being an object.
 */
export interface TemplateRule {
  kind: string;
  rowIndex?: number;
  parts?: { rowIndex?: number; weight: number }[];
  value?: number | null;
  bonus?: number;
  divisor?: number;
  [key: string]: unknown;
}

/** Template structure without id and name (what moduleStructure returns). */
export interface ModuleStructure {
  rows: TemplateRow[];
  vornote: TemplateRule;
  gewichtVornote: number | null;
}

export interface Template extends ModuleStructure {
  id: string;
  name: string;
}

export interface State {
  schemaVersion: number;
  activeSemesterId: string | null;
  settings: Settings;
  semesters: Semester[];
  templates: Template[];
}

/** Options passed to store.commit and on to the re-render. */
export interface CommitMeta {
  undoable?: boolean;
  /** data-fkey of the element to focus after the re-render. */
  focus?: string;
  /** Set when the change came from the sync server, so it is not sent back. */
  source?: 'server';
}

export interface RenderOptions { focus?: string }

/** Context every view receives from main.ts. */
export interface Ctx {
  store: Store;
  sync: Sync;
  state: State;
  sem: Semester;
  settings: Settings;
  /** Current semester week: 0 = before start, weeks + 1 = after end. */
  cw: number;
  rerender: (opts?: RenderOptions) => void;
  update: <T>(fn: (sem: Semester, state: State) => T, meta?: CommitMeta) => T;
  updateModule: <T>(mid: string, fn: (module: Module, state: State) => T, meta?: CommitMeta) => T | undefined;
}
