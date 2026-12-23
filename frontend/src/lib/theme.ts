export type Theme = "light" | "dark";
const KEY = "itops-theme";
/** same as --dur-theme in tokens.css */
export const THEME_MS = 560;

function read(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function initialTheme(): Theme {
  const saved = read();
  if (saved === "light" || saved === "dark") return saved;
  return matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

export function applyTheme(t: Theme): void {
  document.documentElement.dataset.theme = t;
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* private mode / blocked storage: theme still applies for this page */
  }
}

type StartVT = (update: () => void) => { ready: Promise<void> };
let fadeTimer = 0;

/**
 * Switch dark ↔ light. With View Transitions the new theme grows as a circle from `from` (the button);
 * without them colours fade (html.theme-fade); with reduced motion it switches at once.
 * `onChange` runs together with the page change (e.g. the 3D scene's colours).
 */
export function toggleTheme(from?: { x: number; y: number }, onChange?: (t: Theme) => void): Theme {
  const root = document.documentElement;
  const next: Theme = root.dataset.theme === "light" ? "dark" : "light";
  const swap = () => { applyTheme(next); onChange?.(next); };
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const start = (document as Document & { startViewTransition?: StartVT }).startViewTransition;
  if (!from || reduce) { swap(); return next; }
  if (typeof start === "function") {
    const vt = start.call(document, swap);
    const r = Math.hypot(Math.max(from.x, innerWidth - from.x), Math.max(from.y, innerHeight - from.y));
    vt.ready.then(() => {
      root.animate?.({ clipPath: [`circle(0px at ${from.x}px ${from.y}px)`, `circle(${r.toFixed(1)}px at ${from.x}px ${from.y}px)`] },
        { duration: THEME_MS, easing: "cubic-bezier(.65,0,.35,1)", pseudoElement: "::view-transition-new(root)" });
    }).catch(() => { /* skipped transition: the theme is already applied */ });
    return next;
  }
  root.classList.add("theme-fade");
  swap();
  clearTimeout(fadeTimer);
  fadeTimer = window.setTimeout(() => root.classList.remove("theme-fade"), THEME_MS);
  return next;
}
