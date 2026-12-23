type Attrs = Record<string, string | boolean | number | undefined | null | ((e: Event) => void)>;
type Child = Node | string | null | undefined | false;

/**
 * Set "prop: value; --var: value" through the CSSOM. A Content-Security-Policy without 'unsafe-inline'
 * blocks style *attributes* but not `el.style` (CR.6, Task 20), so builders never write `style="…"`.
 */
export function applyStyle(el: ElementCSSInlineStyle, css: string): void {
  for (const decl of css.split(";")) {
    const i = decl.indexOf(":");
    if (i > 0) el.style.setProperty(decl.slice(0, i).trim(), decl.slice(i + 1).trim());
  }
}

/** Tiny element builder. Text is always set via text nodes — never parsed as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (typeof v === "function") el.addEventListener(k.replace(/^on/, ""), v);
    else if (k === "style") applyStyle(el, String(v));
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}
