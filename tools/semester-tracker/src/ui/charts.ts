// Hand-drawn SVG charts: progress ring, sparkline, stacked week bars, range bar.
import { s } from './dom.ts';
import { GRADE_MAX, GRADE_MIN } from '../model.ts';

export function ring(rate: number | null, { size = 56, stroke = 6, label = '' } = {}): SVGSVGElement {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = rate ?? 0;
  return s('svg', { class: 'ring', width: size, height: size, viewBox: `0 0 ${size} ${size}`, role: 'img', 'aria-label': label },
    s('circle', { class: 'ring-bg', cx: size / 2, cy: size / 2, r, 'stroke-width': stroke }),
    s('circle', { class: 'ring-fg', cx: size / 2, cy: size / 2, r, 'stroke-width': stroke, 'stroke-dasharray': `${c * v} ${c}`, transform: `rotate(-90 ${size / 2} ${size / 2})` }),
    s('text', { x: '50%', y: '50%', 'dominant-baseline': 'central', 'text-anchor': 'middle', class: 'ring-text' }, rate == null ? '–' : `${Math.round(v * 100)}%`));
}

/** Grades over weeks. y axis fixed to 1..6 with a pass line at 4. */
export function sparkline(points: { week: number; value: number }[], weeks: number, { width = 180, height = 44, color = 'currentColor', label = '' } = {}): SVGSVGElement {
  const pad = 4;
  const x = (w: number) => pad + ((w - 1) / Math.max(1, weeks - 1)) * (width - 2 * pad);
  const y = (v: number) => pad + (1 - (v - GRADE_MIN) / (GRADE_MAX - GRADE_MIN)) * (height - 2 * pad);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.week).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
  return s('svg', { class: 'spark', width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': label },
    s('line', { class: 'spark-pass', x1: pad, x2: width - pad, y1: y(4), y2: y(4) }),
    points.length > 1 && s('path', { d, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }),
    points.map((p) => s('circle', { cx: x(p.week), cy: y(p.value), r: 2.8, fill: color }, s('title', null, `W${p.week}: ${p.value}`))));
}

/** Stacked bars per week: done (bottom) and missed (top). */
export function weekBars(totals: { week: number; done: number; missed: number }[], currentWeek: number, { height = 150, barW = 40, gap = 18 } = {}): SVGSVGElement {
  const max = Math.max(1, ...totals.map((t) => t.done + t.missed));
  const top = 6;
  const base = height - 22;
  const scale = (base - top) / max;
  const width = totals.length * (barW + gap);
  return s('svg', { class: 'bars', viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': 'Erledigt und verpasst pro Woche' },
    totals.map((t, i) => {
      const x = i * (barW + gap) + gap / 2;
      const hd = t.done * scale;
      const hm = t.missed * scale;
      return s('g', { class: t.week === currentWeek ? 'is-current' : null },
        s('title', null, `W${t.week}: ${t.done} erledigt, ${t.missed} verpasst`),
        s('rect', { class: 'bar-done', x, y: base - hd, width: barW, height: hd, rx: 5 }),
        s('rect', { class: 'bar-missed', x, y: base - hd - hm - (hm && hd ? 2 : 0), width: barW, height: hm, rx: 5 }),
        s('text', { class: 'bar-label', x: x + barW / 2, y: height - 5, 'text-anchor': 'middle' }, `W${t.week}`));
    }));
}

/** Horizontal 1..6 scale with a band (min..max) and a marker (expected). */
export function rangeBar({ min, max, expected }: { min: number | null; max: number | null; expected: number | null }, { width = 320, height = 38 } = {}): SVGSVGElement {
  const pad = 10;
  const x = (v: number) => pad + ((v - GRADE_MIN) / (GRADE_MAX - GRADE_MIN)) * (width - 2 * pad);
  const ticks = [1, 2, 3, 4, 5, 6];
  return s('svg', { class: 'range', viewBox: `0 0 ${width} ${height}`, width: '100%', height, role: 'img', 'aria-label': `Bereich ${min?.toFixed(2)} bis ${max?.toFixed(2)}, erwartet ${expected?.toFixed(2)}` },
    s('line', { class: 'range-axis', x1: pad, x2: width - pad, y1: 14, y2: 14 }),
    ticks.map((t) => [s('line', { class: t === 4 ? 'range-tick pass' : 'range-tick', x1: x(t), x2: x(t), y1: 9, y2: 19 }), s('text', { class: 'range-label', x: x(t), y: height - 2, 'text-anchor': 'middle' }, t)]),
    min != null && s('rect', { class: 'range-band', x: x(min), y: 8, width: Math.max(3, x(max!) - x(min)), height: 12, rx: 6 }),
    expected != null && s('circle', { class: 'range-dot', cx: x(expected), cy: 14, r: 6 }));
}

/** Simple horizontal percentage bar. */
export function pctBar(rate: number | null, color?: string | null): SVGSVGElement {
  return s('svg', { class: 'pct', viewBox: '0 0 100 8', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
    s('rect', { class: 'pct-bg', x: 0, y: 0, width: 100, height: 8, rx: 4 }),
    s('rect', { x: 0, y: 0, width: Math.max(0, (rate ?? 0) * 100), height: 8, rx: 4, fill: color || 'var(--sage)' }));
}
