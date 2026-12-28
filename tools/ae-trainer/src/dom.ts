// Tiny DOM helpers. Text is always inserted as text nodes, never as HTML.
export type Child = Node | string | number | false | null | undefined | Child[];
type Props = Record<string, unknown>;

function fill<E extends Element>(el: E, props: Props | null, kids: Child[]): E {
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'value' || k === 'checked') (el as unknown as Props)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of (kids as unknown[]).flat(Infinity) as Child[]) {
    if (kid != null && kid !== false) el.append(kid as Node | string);
  }
  return el;
}

export const h = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Props | null = null, ...kids: Child[]): HTMLElementTagNameMap[K] =>
  fill(document.createElement(tag), props, kids);
export const s = <K extends keyof SVGElementTagNameMap>(tag: K, props: Props | null = null, ...kids: Child[]): SVGElementTagNameMap[K] =>
  fill(document.createElementNS('http://www.w3.org/2000/svg', tag), props, kids);

export const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
