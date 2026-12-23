import { applyStyle } from "./dom";

const NS = "http://www.w3.org/2000/svg";
type Attrs = Record<string, string | number | null | undefined | false>;

/** SVG element builder. Text goes in as text nodes only. */
export function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (Node | string | null | false)[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "style") applyStyle(el, String(v)); // through the CSSOM, never a style attribute (CR.6)
    else el.setAttribute(k, String(v));
  }
  for (const c of children) if (c !== null && c !== false) el.append(c);
  return el;
}

export const pts = (poly: [number, number][]) => poly.map(([x, y]) => `${x},${y}`).join(" ");
