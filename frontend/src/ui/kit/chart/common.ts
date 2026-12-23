/**
 * Shared pieces of the dashboard charts: SVG builder, legend with counts, a per-mark tooltip,
 * and the same numbers as a table for screen readers. Colours come from CSS classes (theme tokens);
 * every text node is set as text.
 */
import { h } from "../../../lib/dom";

export const NS = "http://www.w3.org/2000/svg";
export interface Seg { key: string; label: string; value: number; cls: string }

export function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, text?: string): SVGElementTagNameMap[K] {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

export const pct = (v: number, total: number) => (total ? Math.round((100 * v) / total) : 0);
export const n = (v: number) => v.toLocaleString("th-TH");

/** <defs> with the hatch used as a second cue for "down" (red and amber are close for deuteranopes) */
export function hatch(id: string): SVGDefsElement {
  const p = s("pattern", { id, width: 4, height: 4, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" });
  p.append(s("rect", { width: 4, height: 4, class: "hatch-bg" }), s("line", { x1: 0, y1: 0, x2: 0, y2: 4, class: "hatch-line" }));
  const d = s("defs");
  d.append(p);
  return d;
}

export function legend(items: Seg[]): HTMLElement {
  return h("ul", { class: "legend" }, ...items.map((i) =>
    h("li", { "data-seg": i.key }, h("i", { class: "sw " + i.cls, "aria-hidden": "true" }), `${i.label} ${n(i.value)}`)));
}

/** A table with the same numbers, for screen readers (the SVG is one image to them). */
export function srTable(caption: string, head: string[], rows: (string | number)[][]): HTMLTableElement {
  return h("table", { class: "sr-only" }, h("caption", {}, caption),
    h("thead", {}, h("tr", {}, ...head.map((x) => h("th", { scope: "col" }, x)))),
    h("tbody", {}, ...rows.map((r) => h("tr", {}, ...r.map((c, i) => (i === 0 ? h("th", { scope: "row" }, String(c)) : h("td", {}, typeof c === "number" ? String(c) : c)))))));
}

/** Hover / focus tooltip: every mark with data-tip shows it. */
export function withTooltip(fig: HTMLElement): void {
  const tip = h("div", { class: "chart-tip", role: "presentation", hidden: true });
  fig.append(tip);
  const show = (e: Event) => {
    const m = (e.target as Element).closest<HTMLElement | SVGElement>("[data-tip]");
    if (!m) return;
    tip.textContent = m.dataset["tip"] ?? "";
    tip.hidden = false;
    const box = fig.getBoundingClientRect?.();
    const r = m.getBoundingClientRect?.();
    if (box && r) {
      tip.style.left = `${Math.max(0, r.left - box.left + r.width / 2)}px`;
      tip.style.top = `${Math.max(0, r.top - box.top)}px`;
    }
  };
  const hide = () => { tip.hidden = true; };
  fig.addEventListener("pointerover", show);
  fig.addEventListener("focusin", show);
  fig.addEventListener("pointerleave", hide);
  fig.addEventListener("focusout", hide);
}

/** A mark that can be clicked or chosen with Enter/Space. */
export function pickable(el: HTMLElement | SVGElement, label: string, onPick: () => void): void {
  el.setAttribute("tabindex", "0");
  el.setAttribute("role", "button");
  el.setAttribute("aria-label", label);
  el.dataset["tip"] = label;
  el.addEventListener("click", onPick);
  el.addEventListener("keydown", (e) => {
    const k = (e as KeyboardEvent).key;
    if (k === "Enter" || k === " ") { e.preventDefault(); onPick(); }
  });
}

export function emptyFig(title: string): HTMLElement {
  return h("figure", { class: "chart" }, h("figcaption", {}, title), h("p", { class: "note chart-empty" }, "ยังไม่มีข้อมูล"));
}
