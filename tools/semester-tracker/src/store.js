// State container: localStorage persistence, one-step undo, subscriptions.
import { migrate } from './migrate.js';

export const STORAGE_KEY = 'semester-tracker';

export function createStore({ storage = globalThis.localStorage, seed }) {
  let state;
  let undoSnapshot = null;
  const listeners = new Set();

  try {
    const raw = storage?.getItem(STORAGE_KEY);
    state = raw ? migrate(JSON.parse(raw)) : null;
  } catch (e) {
    console.warn('Gespeicherte Daten unlesbar, Backup unter', `${STORAGE_KEY}:broken`, e);
    try { storage?.setItem(`${STORAGE_KEY}:broken`, storage.getItem(STORAGE_KEY)); } catch { /* ignore */ }
    state = null;
  }
  if (!state || !state.semesters.length) state = seed();

  const save = () => {
    try { storage?.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { console.warn('Speichern fehlgeschlagen', e); }
  };
  const emit = (meta) => listeners.forEach((fn) => fn(state, meta));
  save();

  return {
    get: () => state,
    /**
     * Apply a change to a clone of the state. `fn` may return a value, which commit returns.
     * With { undoable: true } the previous state is kept for undo().
     */
    commit(fn, { undoable = false, ...meta } = {}) {
      const prev = state;
      const draft = structuredClone(state);
      const result = fn(draft);
      state = draft;
      undoSnapshot = undoable ? prev : null;
      save();
      emit(meta);
      return result;
    },
    replace(next, { undoable = true } = {}) {
      undoSnapshot = undoable ? state : null;
      state = migrate(next);
      save();
      emit({});
    },
    canUndo: () => undoSnapshot != null,
    undo() {
      if (!undoSnapshot) return;
      state = undoSnapshot;
      undoSnapshot = null;
      save();
      emit({});
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/** Active semester of a state (falls back to the first one). */
export const activeSemester = (state) => state.semesters.find((s) => s.id === state.activeSemesterId) ?? state.semesters[0];
