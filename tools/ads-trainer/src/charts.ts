// Small SVG charts: stacked areas, stacked columns, and a line with points. Drawn at the real width, so text stays readable.
import { h, s, type Child } from './dom.ts';

export interface Series { label: string; color: 'kann' | 'nicht' | 'plain'; values: number[] }

export interface Chart {
  kind: 'area' | 'columns' | 'line';
  /** What the chart shows, for screen readers. */
  label: string;
  /** Per position: short text for the axis, long text for the tooltip. */
  x: { short: string; long: string }[];
  series: Series[];
  /** Axis values; the first one is the bottom of the chart. */
  ticks: number[];
  /** Top of the chart, if it isn't the last tick. */
  top?: number;
  format?: (value: number) => string;
  /** Dashed line at a value. */
  ref?: { value: number; label: string };
}

const HEIGHT = 210;
const EDGE = { top: 18, right: 20, bottom: 26, left: 40 };

function draw(c: Chart, width: number, tip: HTMLElement): SVGElement {
  const n = c.x.length;
  const format = c.format ?? String;
  const low = c.ticks[0]!;
  const high = c.top ?? c.ticks.at(-1)!;
  const w = width - EDGE.left - EDGE.right;
  const base = HEIGHT - EDGE.bottom;
  const slot = c.kind === 'area' ? w / Math.max(1, n - 1) : w / n;
  const px = (i: number) => EDGE.left + slot * (c.kind === 'area' ? i : i + 0.5);
  const py = (value: number) => base - ((value - low) / (high - low)) * (base - EDGE.top);

  // Everything but the line is stacked, first series at the bottom.
  const upTo = (k: number, i: number) => c.series.slice(0, k + 1).reduce((sum, x) => sum + x.values[i]!, 0);
  const path = (points: [number, number][]) => points.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('');
  const along = (y: (i: number) => number) => c.x.map((_, i): [number, number] => [px(i), py(y(i))]);

  const marks: Child[] = [];
  if (c.kind === 'columns') {
    const bar = Math.max(1, Math.min(24, slot - 2));
    for (let i = 0; i < n; i++) {
      const highest = c.series.findLastIndex((x) => x.values[i]! > 0);
      c.series.forEach(({ color, values }, k) => {
        if (!values[i]) return;
        const y = py(upTo(k, i));
        const bottom = upTo(k - 1, i) > 0 ? Math.max(y + 1, py(upTo(k - 1, i)) - 2) : base; // gap between the parts
        const r = k === highest ? Math.min(4, bar / 2, bottom - y) : 0;
        const x = px(i) - bar / 2;
        marks.push(s('path', { class: `fill ${color}`, d: `M${x} ${bottom}V${y + r}q0 ${-r} ${r} ${-r}h${bar - 2 * r}q${r} 0 ${r} ${r}V${bottom}z` }));
      });
    }
  } else if (c.kind === 'area') {
    // From the top down, so the lower line stays visible where the upper part is empty.
    for (let k = c.series.length - 1; k >= 0; k--) {
      const { color } = c.series[k]!;
      const line = along((i) => upTo(k, i));
      marks.push(
        s('path', { class: `wash ${color}`, d: `${path([...line, ...along((i) => upTo(k - 1, i)).reverse()])}z` }),
        s('path', { class: `stroke ${color}`, d: path(line) }));
    }
  } else {
    for (const { color, values } of c.series) {
      marks.push(s('path', { class: `stroke ${color}`, d: path(along((i) => values[i]!)) }));
      if (slot >= 10) marks.push(values.map((v, i) => s('circle', { class: `point ${color}`, cx: px(i), cy: py(v), r: 5 })));
    }
  }

  const every = Math.ceil(n / Math.max(1, Math.floor(w / 64)));
  const cursor = s('g');
  const svg = s('svg', { width, height: HEIGHT, tabindex: 0, role: 'img', 'aria-label': `${c.label}. Die Zahlen stehen unten in der Tabelle.` },
    c.ticks.map((t) => [
      s('line', { class: 'grid', x1: EDGE.left, x2: EDGE.left + w, y1: py(t), y2: py(t) }),
      s('text', { x: EDGE.left - 10, y: py(t) + 4, 'text-anchor': 'end' }, format(t)),
    ]),
    c.x.map(({ short }, i) => (n - 1 - i) % every === 0 && s('text', { x: px(i), y: HEIGHT - 6, 'text-anchor': 'middle' }, short)),
    c.kind === 'columns' && cursor,
    c.ref && s('line', { class: 'ref', x1: EDGE.left, x2: EDGE.left + w, y1: py(c.ref.value), y2: py(c.ref.value) }),
    c.kind !== 'columns' && cursor,
    marks,
    c.ref && s('text', { class: 'halo', x: EDGE.left + w, y: py(c.ref.value) - 6, 'text-anchor': 'end' }, `${c.ref.label}: ${format(c.ref.value)}`));

  let current = -1;
  const point = (i: number) => {
    current = i;
    tip.hidden = i < 0;
    if (i < 0) { cursor.replaceChildren(); return; }
    const x = px(i);
    cursor.replaceChildren(c.kind === 'columns'
      ? s('rect', { class: 'band', x: x - slot / 2, y: EDGE.top, width: slot, height: base - EDGE.top })
      : s('line', { class: 'cursor', x1: x, x2: x, y1: EDGE.top, y2: base }));
    tip.replaceChildren(h('p', null, c.x[i]!.long),
      ...[...c.series].reverse().map(({ label, color, values }) => h('div', null, h('i', { class: color }), h('strong', null, format(values[i]!)), ` ${label}`)));
    // Beside the position, on the side with more room.
    const left = x < width / 2 ? x + 14 : x - 14 - tip.offsetWidth;
    tip.style.transform = `translateX(${Math.max(0, Math.min(width - tip.offsetWidth, left))}px)`;
  };
  const clamp = (i: number) => Math.max(0, Math.min(n - 1, i));
  const follow = (e: PointerEvent) => point(clamp(Math.round((e.clientX - svg.getBoundingClientRect().left - px(0)) / slot)));
  svg.addEventListener('pointermove', follow);
  svg.addEventListener('pointerdown', follow);
  svg.addEventListener('pointerleave', () => point(-1));
  svg.addEventListener('focus', () => { if (current < 0 && svg.matches(':focus-visible')) point(n - 1); });
  svg.addEventListener('blur', () => point(-1));
  svg.addEventListener('keydown', (e) => {
    const from = current < 0 ? n - 1 : current;
    const to = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: n - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); point(clamp(to)); }
    else if (e.key === 'Escape') point(-1);
  });
  return svg;
}

export function chart(c: Chart): HTMLElement {
  const tip = h('div', { class: 'tip', hidden: true });
  const plot = h('div', { class: 'plot' });
  let width = 0;
  // Also runs once right after the plot is on the page.
  new ResizeObserver(() => {
    if (!plot.clientWidth || plot.clientWidth === width) return;
    width = plot.clientWidth;
    tip.hidden = true;
    plot.replaceChildren(draw(c, width, tip), tip);
  }).observe(plot);
  return plot;
}
