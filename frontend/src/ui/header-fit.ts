/**
 * The header stays one row on a computer (Q21ข). Instead of wrapping, it tightens step by step until
 * its content fits, and loosens again when there is room. Each step is a CSS rule on `header.top[data-fit]`:
 *   1 the search folds into an icon (opens on click, Ctrl+K or /; styles/search.css) · 2 the place picker shows only
 *   the floor · 3 tighter gaps (styles/nav.css).
 * The page buttons live in the side rail and the floor buttons in the scene, so there are only three steps.
 * Phones (≤ 860 px) have their own layout, with the search on a row of its own; this leaves them alone.
 */
export const FIT_STEPS = 3;
const PHONE = 860;

/** Set the loosest step at which the header fits; returns it. */
export function fitHeader(el: HTMLElement): number {
  let step = 0;
  el.dataset["fit"] = "0";
  while (el.scrollWidth > el.clientWidth + 1 && step < FIT_STEPS) {
    step++;
    el.dataset["fit"] = String(step);
  }
  return step;
}

/** Keep `el` fitted as the window changes, and as its parts change size (floors, pages, the people online that
 * arrive later). A fit ends where it started when nothing changed, so watching its own parts does not loop. */
export function keepFitted(el: HTMLElement): { fit(): void; dispose(): void } {
  let frame = 0;
  const fit = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (!el.isConnected) return;
      if (window.innerWidth <= PHONE) { el.dataset["fit"] = "0"; return; }
      fitHeader(el);
    });
  };
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
  for (const x of [el, ...el.children]) ro?.observe(x);
  window.addEventListener("resize", fit);
  // fonts change widths once they arrive
  void document.fonts?.ready.then(fit);
  fit();
  return { fit, dispose: () => { ro?.disconnect(); window.removeEventListener("resize", fit); cancelAnimationFrame(frame); } };
}

/** A floor named the usual way shows only its number after one "ชั้น"; the full name is its accessible name. */
export function floorLabel(name: string, level: number): { text: string; name: string } {
  return { text: name.trim() === `ชั้น ${level}` ? String(level) : name, name };
}
