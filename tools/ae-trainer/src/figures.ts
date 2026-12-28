// The visuals of the PDF page "Graphs and Visuals", redrawn as SVG. What the word means is in the accent colour.
import { s, type Child } from './dom.ts';
import type { Figure } from './types.ts';

// Drawing area 240 × 150; the axes start at (30, 130).
const line = (d: string, cls = 'hi', more: Record<string, unknown> = {}) => s('path', { d, class: `stroke ${cls}`, ...more });
const box = (x: number, y: number, w: number, h: number, cls = 'node', rx = 4) => s('rect', { x, y, width: w, height: h, rx, class: cls });
const axes = () => line('M30 14V130H226', 'lo');
const grid = () => [40, 70, 100].map((y) => line(`M30 ${y}H226`, 'faint'));

/** Points of a function as an SVG path. */
const curve = (f: (x: number) => number, from = 30, to = 222): string => {
  let d = '';
  for (let x = from; x <= to; x += 4) d += `${d ? 'L' : 'M'}${x} ${f(x).toFixed(1)}`;
  return d;
};
const rising = curve((x) => 130 - 62 * (1 - Math.exp(-(x - 30) / 18)) - (x - 30) * 0.24);

/** Pie slice between two shares of the circle, starting at the top. */
const slice = (from: number, to: number, cls: string, out = 0) => {
  const angle = (share: number) => (share - 0.25) * 2 * Math.PI;
  const mid = angle((from + to) / 2);
  const [cx, cy, r] = [120 + out * Math.cos(mid), 75 + out * Math.sin(mid), 58];
  const at = (share: number) => `${(cx + r * Math.cos(angle(share))).toFixed(1)} ${(cy + r * Math.sin(angle(share))).toFixed(1)}`;
  return s('path', { d: `M${cx.toFixed(1)} ${cy.toFixed(1)}L${at(from)}A${r} ${r} 0 ${to - from > 0.5 ? 1 : 0} 1 ${at(to)}Z`, class: `slice ${cls}` });
};

/** Isometric projection of points in space. */
const iso = (points: number[][]): string => points.map(([x, y, z], i) =>
  `${i ? 'L' : 'M'}${(108 + (x! - y!) * 25).toFixed(1)} ${(58 + (x! + y!) * 14.4 - z! * 28).toFixed(1)}`).join('');

const arrow = (d: string, x: number, y: number, turn: number) => [
  line(d, 'lo'), s('path', { d: 'M-7 -4L0 0L-7 4Z', class: 'head', transform: `translate(${x} ${y}) rotate(${turn})` })];

const DOTS = [[48, 112], [58, 96], [66, 108], [74, 90], [83, 99], [92, 80], [98, 95], [107, 88], [116, 70], [121, 84], [133, 78], [140, 60], [148, 72], [157, 64], [165, 50], [172, 62], [181, 44], [190, 54], [199, 36], [208, 42], [214, 28]] as const;

const draw: Record<Figure, () => Child[]> = {
  'bar-chart': () => [grid(), [104, 84, 60, 48, 30, 14].map((ht, i) => s('path', { class: 'fill', d: `M${40 + i * 31} 130v${-(ht - 4)}q0 -4 4 -4h14q4 0 4 4v${ht - 4}z` })), axes()],
  'line-graph': () => [grid(), [79, 128, 177, 226].map((x) => line(`M${x} 14V130`, 'faint')), axes(), line('M30 122L50 92L72 62L90 74L100 98L122 80L134 60L144 78L166 46L178 54L200 30L222 20')],
  table: () => [box(30, 16, 180, 118, 'panel'), s('path', { class: 'fill', d: 'M30 20q0 -4 4 -4h172q4 0 4 4v18h-180z' }),
    [38, 57, 76, 95, 114].map((y) => line(`M30 ${y}H210`, 'lo')), [75, 120, 165].map((x) => line(`M${x} 16V134`, 'lo')),
    [47, 66, 85, 104, 124].map((y, r) => [40, 86, 131, 176].map((x, c) => line(`M${x} ${y}h${14 + ((r * 7 + c * 5) % 11)}`, 'faint')))],
  'pie-chart': () => [slice(0, 0.27, 'hi', 9), slice(0.27, 0.5, 'n1'), slice(0.5, 0.78, 'n2'), slice(0.78, 0.91, 'n3'), slice(0.91, 1, 'n1')],
  map: () => [box(30, 12, 180, 126, 'sea'),
    s('path', { class: 'land', d: 'M96 34L122 26L140 38L136 60L112 66L92 56Z' }),
    s('path', { class: 'land', d: 'M140 38L172 22L210 30V70L176 74L136 60Z' }),
    s('path', { class: 'land hi', d: 'M112 66L136 60L176 74L170 98L136 104L108 90Z' }),
    s('path', { class: 'land', d: 'M176 74L210 70V118L186 124L170 98Z' }),
    s('path', { class: 'land', d: 'M108 90L136 104L130 126L98 138H70L74 108Z' }),
    s('path', { class: 'land', d: 'M52 44L66 32L78 46L72 74L56 78L48 62Z' }),
    [75, 120, 165].map((x) => line(`M${x} 12V138`, 'faint', { 'stroke-dasharray': '3 4' })), [44, 75, 106].map((y) => line(`M30 ${y}H210`, 'faint', { 'stroke-dasharray': '3 4' }))],
  'organizational-chart': () => [line('M120 32V56M46 72V56H194V72M120 56V72M46 88V112M120 88V104H92V112M120 104H148V112M194 88V112', 'lo'),
    box(90, 12, 60, 22, 'fill'), [18, 92, 166].map((x) => box(x, 68, 56, 22)), [22, 72, 126, 176].map((x) => box(x, 112, 42, 20))],
  flowchart: () => [arrow('M120 32V50', 120, 54, 90), arrow('M146 76H172', 178, 76, 0), arrow('M120 98V112', 120, 118, 90), arrow('M94 76H66', 60, 76, 180),
    box(90, 10, 60, 22, 'fill', 11), s('path', { class: 'node', d: 'M120 54L148 76L120 98L92 76Z' }), box(178, 65, 46, 22), box(14, 65, 46, 22), box(90, 118, 60, 22, 'fill', 11)],
  'technical-drawing': () => [
    // Notched block with a hole: lower top, front, upper top, side.
    [[[0, 0, 1], [1.3, 0, 1], [1.3, 2, 1], [0, 2, 1]], [[0, 2, 0], [3, 2, 0], [3, 2, 2], [1.3, 2, 2], [1.3, 2, 1], [0, 2, 1]],
      [[1.3, 0, 2], [3, 0, 2], [3, 2, 2], [1.3, 2, 2]], [[3, 0, 0], [3, 2, 0], [3, 2, 2], [3, 0, 2]]].map((face) => s('path', { class: 'node', d: `${iso(face)}Z` })),
    [0.62, 0.42].map((r) => s('path', { class: 'node', d: `${iso(Array.from({ length: 36 }, (_, i) => [3, 1 + r * Math.cos(i * Math.PI / 18), 1 + r * Math.sin(i * Math.PI / 18)]))}Z` })),
    // Dimension lines: length, depth, height.
    [[[0, 2.5, 0], [3, 2.5, 0]], [[3.5, 2, 0], [3.5, 0, 0]], [[-0.35, 2.35, 0], [-0.35, 2.35, 1]]].map((ends) => [line(iso(ends)), ends.map((end) => line(iso([end]) + 'h0', 'hi', { style: 'stroke-width:7' }))])],
  'scatter-diagram': () => [grid(), axes(), DOTS.map(([cx, cy]) => s('circle', { class: 'fill', cx, cy, r: 4 }))],
  'solid-line': () => [axes(), line(rising)],
  'broken-line': () => [axes(), line(rising, 'hi', { 'stroke-dasharray': '14 9' })],
  'dotted-line': () => [axes(), line(rising, 'hi', { 'stroke-dasharray': '0.1 7' })],
  'y-axis': () => [line('M30 130H226', 'lo'), line(curve((x) => 60 + ((x - 126) / 96) ** 2 * 45), 'lo'), line('M30 130V14M24 22L30 13L36 22')],
  'x-axis': () => [line('M30 14V130', 'lo'), line(curve((x) => 60 + ((x - 126) / 96) ** 2 * 45), 'lo'), line('M30 130H226M218 124L227 130L218 136')],
  'curved-line': () => [axes(), line(curve((x) => 36 + ((x - 126) / 96) ** 2 * 62))],
  'fluctuating-line': () => [axes(), line('M30 92L52 48L70 104L90 30L110 96L132 34L148 78L172 26L190 84L206 54L222 100')],
  'undulating-line': () => [axes(), line(curve((x) => 72 - 30 * Math.sin(((x - 30) / 96) * 2 * Math.PI)))],
};

export const figure = (name: Figure): SVGElement => s('svg', { class: 'figure', viewBox: '0 0 240 150', role: 'img', 'aria-label': 'Abbildung' }, draw[name]());
