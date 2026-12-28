// Shared state, API access and view handling.
import { h } from './dom.ts';
import type { Content, Progress } from './types.ts';

export const app = { content: null as unknown as Content, progress: null as unknown as Progress };

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`API ${status}`);
    this.status = status;
  }
}

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`api/${path}`, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new ApiError(res.status);
  return res.json() as Promise<T>;
}

export async function load(): Promise<void> {
  [app.content, app.progress] = await Promise.all([request<Content>('content'), request<Progress>('progress')]);
}

let pending: Promise<unknown> = Promise.resolve();

/** Read data from the server, after everything that is still being saved. */
export const read = <T>(path: string): Promise<T> => pending.then(() => request<T>(path));

/** Change data on the server. Runs one at a time, so an older answer never replaces a newer one. */
export function save(path: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown): Promise<boolean> {
  const run = pending.then(async () => {
    try {
      app.progress = await request<Progress>(path, method, body);
      return true;
    } catch (err) {
      // The page stays as it is, so nothing is lost: log in elsewhere, then try again.
      if (err instanceof ApiError && err.status === 401) toast('Sitzung abgelaufen. ', h('a', { href: 'login', target: '_blank' }, 'In neuem Tab anmelden'), ', dann hier nochmals versuchen.');
      else toast('Nicht gespeichert. Läuft der Server noch?');
      return false;
    }
  });
  pending = run;
  return run;
}

let toastTimer = 0;
export function toast(...content: (string | Node)[]): void {
  const el = document.getElementById('toast')!;
  el.replaceChildren(...content);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), content.length > 1 ? 12_000 : 3500);
}

// ---------- views ----------

type KeyHandler = (key: string) => boolean | void;
let onKey: KeyHandler | null = null;
let cleanup: (() => void) | null = null;

/** Replace the page content. `keys` returns true if it used the key; `leave` runs when the view is replaced. */
export function show(node: Node, opts: { keys?: KeyHandler; leave?: () => void } = {}): void {
  cleanup?.();
  cleanup = opts.leave ?? null;
  onKey = opts.keys ?? null;
  const main = document.getElementById('main')!;
  main.replaceChildren(node);
  main.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

document.addEventListener('keydown', (e) => {
  const el = e.target as HTMLElement;
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || el.closest('input, textarea, select')) return;
  if ((e.key === ' ' || e.key === 'Enter') && el.closest('button, a, summary')) return; // native click
  if (onKey?.(e.key)) e.preventDefault();
});
