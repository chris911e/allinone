// Building blocks shared by the views: text, code, graphs, answer, star, note, bar.
import { app, save } from './app.ts';
import { h, s, type Child } from './dom.ts';
import { cardOf, type Tally } from './logic.ts';
import type { Figure, Question } from './types.ts';

const CODE_LINE = /;(\s*\/\/.*)?$/;

/** Text with line breaks, "- " lists, `code`, and lines of code. */
export function rich(text: string): Node[] {
  const inline = (line: string): Child[] => line.split('`').map((part, i) => (i % 2 ? h('code', null, part) : part));
  const out: Node[] = [];
  for (const line of text.split('\n')) {
    const last = out.at(-1);
    if (line.startsWith('- ')) {
      const list = last instanceof HTMLUListElement ? last : h('ul');
      if (list !== last) out.push(list);
      list.append(h('li', null, inline(line.slice(2))));
    } else if (CODE_LINE.test(line)) {
      if (last instanceof HTMLPreElement) last.append(`\n${line}`);
      else out.push(h('pre', { tabindex: 0 }, line));
    } else if (line.trim()) out.push(h('p', null, inline(line)));
  }
  return out;
}

export const codeBlock = (code: string): HTMLElement => h('pre', { tabindex: 0 }, h('code', null, code));

export function graph(name: string): SVGElement {
  const fig: Figure = app.content.figures[name]!;
  const unit = 58;
  const pad = 24;
  const label = (id: string) => id.replace(/'+$/, ''); // ' only keeps ids unique
  const halfWidth = (id: string) => Math.max(16, label(id).length * 4.4 + 7);
  const at = (id: string): [number, number] => [fig.nodes[id]![0] * unit, fig.nodes[id]![1] * unit];
  const ids = Object.keys(fig.nodes);
  const left = Math.min(...ids.map((id) => at(id)[0] - halfWidth(id)));
  const right = Math.max(...ids.map((id) => at(id)[0] + halfWidth(id)));
  const bottom = Math.max(...ids.map((id) => at(id)[1]));
  const w = right - left + 8;
  const ht = bottom + 2 * pad;
  // Distance from the node's centre to its border, in direction (dx, dy).
  const reach = (id: string, dx: number, dy: number) =>
    (halfWidth(id) === 16 ? 16 : Math.min(halfWidth(id) / Math.abs(dx || 1e-9), 16 / Math.abs(dy || 1e-9)));
  const marker = `arrow-${name}`;
  return s('svg', { class: 'graph', viewBox: `${left - 4} ${-pad} ${w} ${ht}`, width: w, height: ht, role: 'img', 'aria-label': 'Abbildung: ' + fig.edges.map((e) => e.map(label).join(' ')).join(', ') },
    fig.directed && s('defs', null, s('marker', { id: marker, viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, orient: 'auto' }, s('path', { d: 'M0 0L8 4L0 8z' }))),
    fig.edges.map(([a, b, weight]) => {
      const [[x1, y1], [x2, y2]] = [at(a), at(b)];
      const len = Math.hypot(x2 - x1, y2 - y1);
      const [dx, dy] = [(x2 - x1) / len, (y2 - y1) / len];
      const [ra, rb] = [reach(a, dx, dy), reach(b, dx, dy) + (fig.directed ? 2 : 0)];
      return [
        s('line', { x1: x1 + dx * ra, y1: y1 + dy * ra, x2: x2 - dx * rb, y2: y2 - dy * rb, 'marker-end': fig.directed && `url(#${marker})` }),
        weight && s('text', { class: 'weight', x: (x1 + x2) / 2, y: (y1 + y2) / 2 }, weight),
      ];
    }),
    ids.map((id) => {
      const [x, y] = at(id);
      const hw = halfWidth(id);
      return label(id) === '→'
        ? s('text', { class: 'becomes', x, y }, '→')
        : [s('rect', { x: x - hw, y: y - 16, width: 2 * hw, height: 32, rx: halfWidth(id) === 16 ? 16 : 6 }), s('text', { x, y }, label(id))];
    }));
}

export const labels = (q: Question): Child[] => [h('span', { class: 'label' }, q.topic), h('span', { class: 'muted' }, q.difficulty)];

export function starButton(id: number): HTMLElement {
  const btn = h('button', {
    type: 'button', class: 'link star',
    onClick: async () => { await save(`cards/${id}`, 'PATCH', { star: !cardOf(app.progress, id).star }); paint(); },
  });
  const paint = () => {
    const on = cardOf(app.progress, id).star;
    btn.textContent = on ? '★ Gemerkt' : '☆ Merken';
    btn.setAttribute('aria-pressed', String(on));
  };
  paint();
  return btn;
}

export const prompt = (q: Question): HTMLElement => h('div', { class: q.question.length > 200 ? 'prompt long' : 'prompt' },
  rich(q.question), q.code && codeBlock(q.code), q.figure && graph(q.figure));

export const solution = (q: Question): HTMLElement => h('div', { class: 'solution' },
  h('div', { class: 'answer' }, rich(q.answer)),
  q.fix && h('div', { class: 'fix' }, h('h3', null, 'Korrektur zum Fragenkatalog'), rich(q.fix)),
  q.more && h('div', null, h('h3', null, 'Ergänzung'), rich(q.more)),
  (q.example || q.example_figure) && h('div', null, h('h3', null, 'Beispiel'), q.example && codeBlock(q.example), q.example_figure && graph(q.example_figure)));

/** Own note: a link until there is one. */
export function noteField(id: number): HTMLElement {
  const { note } = cardOf(app.progress, id);
  const field = h('textarea', {
    rows: 2, maxlength: 5000, 'aria-label': 'Eigene Notiz', placeholder: 'Eselsbrücke, Stichworte …', value: note,
    onChange: () => { void save(`cards/${id}`, 'PATCH', { note: field.value.trim() }); },
  });
  const box = h('div', { class: 'note' });
  const open = () => box.replaceChildren(h('h3', null, 'Eigene Notiz'), field);
  if (note) open();
  else box.append(h('button', { type: 'button', class: 'link', onClick: () => { open(); field.focus(); } }, 'Notiz hinzufügen'));
  return box;
}

export const bar = (t: Tally): HTMLElement => h('span', { class: 'bar', 'aria-hidden': 'true' },
  (['kann', 'nicht', 'neu'] as const).map((k) => t[k] > 0 && h('i', { class: k, style: `flex-grow:${t[k]}` })));
