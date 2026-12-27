// Connect screen: shown instead of the app until a sync server is configured.
import { h } from './dom.ts';
import { toast } from './toast.ts';
import { download, exportJSON } from '../io.ts';
import type { RenderOptions, State } from '../types.ts';
import type { Sync } from '../sync.ts';

export function renderConnect({ sync, state, rerender }: { sync: Sync; state: State; rerender: (opts?: RenderOptions) => void }): HTMLElement {
  const url = h('input', { type: 'url', required: true, placeholder: 'https://tracker.example.ch', 'data-fkey': 'sync-url', autocomplete: 'off', spellcheck: 'false' });
  const token = h('input', { type: 'password', required: true, 'data-fkey': 'sync-token', autocomplete: 'off' });
  const submit = h('button', { type: 'submit', class: 'btn btn-primary', 'data-fkey': 'sync-connect' }, 'Verbinden');
  const field = (label: string, input: Node, hint: string) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input, h('small', { class: 'field-hint' }, hint));
  const form = h('form', { class: 'connect-form' },
    field('Server-URL', url, 'https://, oder http://localhost auf diesem Gerät'),
    field('Token', token, 'API_TOKEN aus der .env des Servers'),
    h('div', { class: 'btn-row' }, submit));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    submit.disabled = true;
    try {
      await sync.connect(url.value, token.value);
      toast('Mit Server verbunden');
      rerender();
    } catch (err) {
      toast('Verbinden fehlgeschlagen', { hint: (err as Error).message });
      submit.disabled = false;
    }
  });
  const hasData = state.templates.length > 0 || state.semesters.some((s) => s.modules.length > 0);
  return h('main', { id: 'main', tabindex: '-1', class: 'view connect' },
    h('section', { class: 'card' },
      h('div', { class: 'brand' }, h('span', { class: 'brand-mark', 'aria-hidden': 'true' }), h('h1', null, 'Semester-Tracker')),
      h('p', null, 'Verbinde die App mit deinem Server. Dort liegen deine Daten; dieser Browser behält eine Kopie, damit auch offline alles funktioniert.'),
      form),
    hasData && h('section', { class: 'card' },
      h('h2', null, 'Daten in diesem Browser'),
      h('p', { class: 'muted small' }, 'Hier sind schon Daten gespeichert. Ist der Server leer, werden sie beim Verbinden hochgeladen. Hat er schon Daten, wirst du gefragt, welche gelten sollen.'),
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn', 'data-fkey': 'connect-export', onClick: () => download(`semester-tracker-${new Date().toISOString().slice(0, 10)}.json`, exportJSON(state)) }, 'Export JSON'))));
}
