// Toasts with optional "Rückgängig" action. Polite live region for screen readers.
import { h } from './dom.ts';

let region: HTMLElement | undefined;
let current: HTMLElement | null | undefined;

export function toast(message: string, { undo, hint, duration = 6000 }: { undo?: (() => void) | null; hint?: string | null; duration?: number } = {}): () => void {
  region ??= document.getElementById('toasts')!;
  current?.remove();
  const el = h('div', { class: 'toast', role: 'status' },
    h('div', { class: 'toast-text' }, h('span', null, message), hint && h('small', null, hint)),
    undo && h('button', { class: 'btn btn-ghost toast-undo', type: 'button', onClick: () => { undo!(); dismiss(); } }, 'Rückgängig'),
    h('button', { class: 'btn-icon toast-close', type: 'button', 'aria-label': 'Hinweis schliessen', onClick: () => dismiss() }, '×'));
  const dismiss = () => { el.classList.add('out'); setTimeout(() => el.remove(), 150); if (current === el) current = null; };
  region.append(el);
  current = el;
  setTimeout(dismiss, duration + (hint ? 3000 : 0));
  return dismiss;
}

/** Called after every non-undo commit: an undo toast for an older change is no longer valid. */
export function invalidateUndo(): void {
  current?.querySelector('.toast-undo')?.remove();
}
