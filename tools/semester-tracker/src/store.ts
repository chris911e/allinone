// State container: localStorage persistence (the offline cache when server sync is on), one-step undo, subscriptions.
import { migrate } from './migrate.ts';
import type { CommitMeta, Semester, State } from './types.ts';

export type Store = ReturnType<typeof createStore>;
export type StoreListener = (state: State, meta: CommitMeta) => void;

export const STORAGE_KEY = 'semester-tracker';

export function createStore({ storage = globalThis.localStorage, seed }: { storage?: Pick<Storage, 'getItem' | 'setItem'> | null; seed: () => State }) {
  // Typed as State: the null below only lives until the seed fallback a few lines down.
  let state: State;
  let undoSnapshot: State | null = null;
  const listeners = new Set<StoreListener>();

  try {
    const raw = storage?.getItem(STORAGE_KEY);
    state = raw ? migrate(JSON.parse(raw)) : (null as unknown as State);
  } catch (e) {
    console.warn('Gespeicherte Daten unlesbar, Backup unter', `${STORAGE_KEY}:broken`, e);
    try { storage?.setItem(`${STORAGE_KEY}:broken`, storage.getItem(STORAGE_KEY)!); } catch { /* ignore */ }
    state = null as unknown as State;
  }
  if (!state || !state.semesters.length) state = seed();

  const save = () => {
    try { storage?.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { console.warn('Speichern fehlgeschlagen', e); }
  };
  const emit = (meta: CommitMeta) => listeners.forEach((fn) => fn(state, meta));
  save();

  return {
    get: () => state,
    /**
     * Apply a change to a clone of the state. `fn` may return a value, which commit returns.
     * With { undoable: true } the previous state is kept for undo().
     */
    commit<T>(fn: (draft: State) => T, { undoable = false, ...meta }: CommitMeta = {}): T {
      const prev = state;
      const draft = structuredClone(state);
      const result = fn(draft);
      state = draft;
      undoSnapshot = undoable ? prev : null;
      save();
      emit(meta);
      return result;
    },
    /** Replace the whole state (import, reset, or data from the server with source: 'server'). */
    replace(next: unknown, { undoable = true, source }: { undoable?: boolean; source?: CommitMeta['source'] } = {}) {
      const migrated = migrate(next); // throws before touching anything if the data is unusable
      undoSnapshot = undoable ? state : null;
      state = migrated;
      save();
      emit(source ? { source } : {});
    },
    canUndo: () => undoSnapshot != null,
    undo() {
      if (!undoSnapshot) return;
      state = undoSnapshot;
      undoSnapshot = null;
      save();
      emit({});
    },
    subscribe(fn: StoreListener) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/** Active semester of a state (falls back to the first one). */
export const activeSemester = (state: State): Semester => state.semesters.find((s) => s.id === state.activeSemesterId) ?? state.semesters[0];
