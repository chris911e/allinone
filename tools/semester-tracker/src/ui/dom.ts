// Tiny DOM helpers. Text is always inserted as text nodes (no innerHTML with user data).

/** Event whose currentTarget is the element the listener was set on. */
type On<E extends Event> = (e: E & { currentTarget: HTMLElement }) => void;

/**
 * Element props: attributes (null / false skip), `class`, `style` as an object,
 * `value` / `checked` / `selected` / `indeterminate` as properties, `onXxx` as listeners.
 */
export interface Props {
  [key: string]: unknown;
  class?: string | null;
  style?: Record<string, string>;
  onClick?: On<MouseEvent>;
  onDblclick?: On<MouseEvent>;
  onKeydown?: On<KeyboardEvent>;
  onInput?: On<Event>;
  onChange?: On<Event>;
  onSubmit?: On<SubmitEvent>;
}

/** Anything h() / s() accept as a child: nodes, text, and null / false / undefined (skipped). */
export type Child = Node | string | number | boolean | null | undefined | Child[];

function apply(el: HTMLElement | SVGElement, props: Props | null | undefined): void {
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'class') el.setAttribute('class', v as string);
    else if (k === 'style' && typeof v === 'object') for (const [p, val] of Object.entries(v)) el.style.setProperty(p, val as string);
    else if (k === 'value' || k === 'checked' || k === 'selected' || k === 'indeterminate') (el as any)[k] = v;
    else el.setAttribute(k, v === true ? '' : (v as string));
  }
}

function append<E extends Element>(el: E, kids: Child[]): E {
  for (const kid of (kids as unknown[]).flat(Infinity) as Child[]) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Props | null, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  apply(el, props);
  return append(el, kids);
}

export function s<K extends keyof SVGElementTagNameMap>(tag: K, props?: Props | null, ...kids: Child[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  apply(el, props);
  return append(el, kids);
}

export const $ = <E extends Element = HTMLElement>(sel: string, root: ParentNode = document): E | null => root.querySelector<E>(sel);
export const $$ = <E extends Element = HTMLElement>(sel: string, root: ParentNode = document): E[] => [...root.querySelectorAll<E>(sel)];

export const icons = {
  check: () => s('svg', { viewBox: '0 0 16 16', class: 'ic ic-check', 'aria-hidden': 'true' }, s('path', { d: 'M3.5 8.5l3 3 6-7' })),
  cross: () => s('svg', { viewBox: '0 0 16 16', class: 'ic ic-cross', 'aria-hidden': 'true' }, s('path', { d: 'M4.5 4.5l7 7M11.5 4.5l-7 7' })),
  dots: () => s('svg', { viewBox: '0 0 16 16', class: 'ic', 'aria-hidden': 'true' }, s('circle', { cx: 3.5, cy: 8, r: 1.3 }), s('circle', { cx: 8, cy: 8, r: 1.3 }), s('circle', { cx: 12.5, cy: 8, r: 1.3 })),
  grip: () => s('svg', { viewBox: '0 0 16 16', class: 'ic', 'aria-hidden': 'true' }, ...[5, 11].flatMap((x) => [4, 8, 12].map((y) => s('circle', { cx: x, cy: y, r: 1.1 })))),
  chevron: () => s('svg', { viewBox: '0 0 16 16', class: 'ic ic-chevron', 'aria-hidden': 'true' }, s('path', { d: 'M4 6l4 4 4-4' })),
  gear: () => s('svg', { viewBox: '0 0 16 16', class: 'ic', 'aria-hidden': 'true' }, s('circle', { cx: 8, cy: 8, r: 2.2 }), s('path', { d: 'M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6l1.4 1.4M11 11l1.4 1.4M3.6 12.4L5 11M11 5l1.4-1.4' })),
  plus: () => s('svg', { viewBox: '0 0 16 16', class: 'ic', 'aria-hidden': 'true' }, s('path', { d: 'M8 3v10M3 8h10' })),
  moon: () => s('svg', { viewBox: '0 0 16 16', class: 'ic', 'aria-hidden': 'true' }, s('path', { d: 'M13 9.5A5.5 5.5 0 016.5 3a5.5 5.5 0 106.5 6.5z' })),
  sun: () => s('svg', { viewBox: '0 0 16 16', class: 'ic', 'aria-hidden': 'true' }, s('circle', { cx: 8, cy: 8, r: 3 }), s('path', { d: 'M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1 1M12 12l1 1M3 13l1-1M12 4l1-1' })),
};

/** Format a cell grade compactly: 6 → "6.0", 5.375 → "5.375". */
export const fmtCell = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(Number(v.toFixed(3))));

export const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
