/**
 * Floating panels over the stage: drag by the header, minimise to a chip, resize from the corner,
 * Alt+arrows to move, double-click the header to go back, remembered in localStorage (UI values only, §6).
 *
 * A panel keeps its own DOM and CSS default place; this only adds behaviour. Until someone moves it,
 * nothing inline is set, so the stylesheet decides. Moving sets left/top (never animated: layout
 * properties only change under the pointer, transitions stay on transform/opacity).
 * On small screens the stylesheet turns panels into bottom sheets and dragging is off.
 */
import { h } from "../../lib/dom";
import { type IconName, icon } from "./icon";

export const PANELS_KEY = "itops.panels.v1";
/** Same break as the page layout (styles.css): below it the drawer and dock are bottom sheets. */
const SHEET_MQ = "(max-width: 860px)";
const KEEP = 48; // px of the header that must stay on screen
const STEP = 16; // Alt+arrow
const Z0 = 10; // panels stack from here; toast and pages sit above (styles.css)

export interface PanelState { x?: number; y?: number; w?: number; h?: number; min?: boolean }
type Size = { w: number; h: number };

export interface FloatingPanel {
  el: HTMLElement;
  /** the "ย่อ" button, for panels that rebuild their header (the drawer) */
  minButton: HTMLButtonElement;
  grip: HTMLElement;
  front(): void;
  minimize(): void;
  restore(): void;
  /** back to the stylesheet's place and size */
  reset(): void;
  minimized(): boolean;
  dispose(): void;
}

/** Keep KEEP px of a `w`-wide header inside a `cw` × `ch` stage. */
export function clampPos(p: { x: number; y: number }, w: number, cw: number, ch: number): { x: number; y: number } {
  return {
    x: Math.round(Math.min(Math.max(p.x, KEEP - w), Math.max(0, cw - KEEP))),
    y: Math.round(Math.min(Math.max(p.y, 0), Math.max(0, ch - KEEP))),
  };
}

function load(): Record<string, PanelState> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(PANELS_KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, PanelState>) : {};
  } catch {
    return {};
  }
}
function save(id: string, s: PanelState | null): void {
  try {
    const all = Object.fromEntries(Object.entries(load()).filter(([k]) => k !== id));
    if (s && Object.keys(s).length) all[id] = s;
    if (Object.keys(all).length) localStorage.setItem(PANELS_KEY, JSON.stringify(all));
    else localStorage.removeItem(PANELS_KEY);
  } catch { /* private mode: the layout just isn't remembered */ }
}
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const sheet = () => typeof matchMedia === "function" && matchMedia(SHEET_MQ).matches;
const INTERACTIVE = "button, a, input, select, textarea, [role=tab], .fp-grip";

interface Entry { el: HTMLElement; order: number; escapable: boolean; isOpen: () => boolean; fp: FloatingPanel }
const panels = new Set<Entry>();
let seq = 0;

function restack(): void {
  [...panels].sort((a, b) => a.order - b.order).forEach((p, i) => { p.el.style.zIndex = String(Z0 + i); });
}

/**
 * True when `el` is the panel Esc should close: the most recently used panel that is open, not minimised,
 * and closable by Esc. Elements that aren't floating panels always get true (no opinion).
 */
export function isTopPanel(el: HTMLElement): boolean {
  const mine = [...panels].find((p) => p.el === el);
  if (!mine) return true;
  const open = [...panels].filter((p) => p.escapable && p.isOpen() && !p.fp.minimized());
  const top = open.sort((a, b) => b.order - a.order)[0];
  return top === mine;
}

/** "จัดหน้าต่างใหม่": every panel back to its default place, nothing minimised, saved layout forgotten. */
export function resetPanels(): void {
  for (const p of panels) p.fp.reset();
  try { localStorage.removeItem(PANELS_KEY); } catch { /* private mode */ }
}

export function floatingPanel(o: {
  id: string; el: HTMLElement; label: string; icon: IconName;
  /** selector of the drag handle inside `el` (may be re-rendered) */
  handle: string;
  /** the positioned box the panel floats in */
  container: HTMLElement;
  /** where minimised chips go */
  tray: HTMLElement;
  isOpen: () => boolean;
  min?: Size; max?: Size;
  /** false for panels Esc must not close (the arrange dock) */
  escapable?: boolean;
}): FloatingPanel {
  const { el, container } = o;
  const min = o.min ?? { w: 240, h: 120 };
  const max = o.max ?? { w: 960, h: 2000 };
  let state: PanelState = {};
  {
    const s = load()[o.id];
    if (s && typeof s === "object") {
      const x = num(s.x), y = num(s.y), w = num(s.w), hh = num(s.h);
      if (x !== undefined && y !== undefined) { state.x = x; state.y = y; }
      if (w !== undefined) state.w = w;
      if (hh !== undefined) state.h = hh;
      if (s.min === true) state.min = true;
    }
  }

  el.classList.add("fp");
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", o.label);

  const minButton = h("button", { type: "button", class: "fp-btn", "aria-label": `ย่อ ${o.label}`, title: "ย่อหน้าต่าง" },
    icon("minus", { size: 16 }));
  minButton.addEventListener("click", (e) => { e.stopPropagation(); fp.minimize(); });
  const grip = h("span", { class: "fp-grip", "aria-hidden": "true" });
  const chip = h("button", { type: "button", class: "fp-chip", hidden: true, "aria-label": `เปิด ${o.label} อีกครั้ง` },
    icon(o.icon, { size: 16 }), h("span", {}, o.label));
  chip.addEventListener("click", () => { fp.restore(); el.querySelector<HTMLElement>(o.handle)?.focus(); });
  o.tray.append(chip);
  if (!el.contains(grip)) el.append(grip);

  const box = () => ({ cw: container.clientWidth, ch: container.clientHeight });
  /** where the panel is now, relative to the container (works before it was ever moved) */
  function here(): { x: number; y: number } {
    if (state.x !== undefined && state.y !== undefined) return { x: state.x, y: state.y };
    const r = el.getBoundingClientRect(), c = container.getBoundingClientRect();
    return { x: r.left - c.left, y: r.top - c.top };
  }
  function persist(): void {
    save(o.id, state);
  }

  /** apply the state to the element; on a phone only "minimised" applies */
  function apply(): void {
    el.classList.toggle("fp-min", state.min === true);
    const phone = sheet();
    el.classList.toggle("fp-sheet", phone);
    const placed = !phone && state.x !== undefined && state.y !== undefined;
    el.classList.toggle("fp-placed", placed);
    if (placed) {
      const { cw, ch } = box();
      const p = cw > 0 ? clampPos({ x: state.x ?? 0, y: state.y ?? 0 }, el.offsetWidth || min.w, cw, ch)
        : { x: state.x ?? 0, y: state.y ?? 0 };
      el.style.left = `${p.x}px`;
      el.style.top = `${p.y}px`;
    } else {
      el.style.left = el.style.top = "";
    }
    el.style.width = !phone && state.w !== undefined ? `${state.w}px` : "";
    el.style.height = !phone && state.h !== undefined ? `${state.h}px` : "";
    el.style.maxHeight = !phone && state.h !== undefined ? "none" : "";
    sync();
  }
  function sync(): void {
    chip.hidden = !(state.min === true && o.isOpen());
  }
  function moveTo(x: number, y: number): void {
    const { cw, ch } = box();
    const p = clampPos({ x, y }, el.offsetWidth || min.w, cw, ch);
    state.x = p.x;
    state.y = p.y;
    apply();
  }

  // ---- drag by the header
  el.addEventListener("pointerdown", (e) => {
    fp.front();
    const t = e.target as Element | null;
    const handle = t?.closest<HTMLElement>(o.handle);
    if (!handle || !el.contains(handle) || t?.closest(INTERACTIVE) || e.button !== 0 || sheet()) return;
    e.preventDefault();
    const start = here(), sx = e.clientX, sy = e.clientY, pid = e.pointerId;
    handle.setPointerCapture?.(pid);
    el.classList.add("fp-drag");
    const move = (m: PointerEvent) => moveTo(start.x + m.clientX - sx, start.y + m.clientY - sy);
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      el.classList.remove("fp-drag");
      persist();
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  });

  // ---- resize from the corner
  grip.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || sheet()) return;
    e.preventDefault();
    e.stopPropagation();
    fp.front();
    const pos = here();
    const w0 = el.offsetWidth, h0 = el.offsetHeight, sx = e.clientX, sy = e.clientY;
    grip.setPointerCapture?.(e.pointerId);
    const move = (m: PointerEvent) => {
      const { cw, ch } = box();
      const capW = Math.min(max.w, cw > 0 ? cw - Math.max(0, pos.x) : max.w);
      const capH = Math.min(max.h, ch > 0 ? ch - Math.max(0, pos.y) : max.h);
      state.w = Math.round(Math.max(min.w, Math.min(capW, w0 + m.clientX - sx)));
      state.h = Math.round(Math.max(min.h, Math.min(capH, h0 + m.clientY - sy)));
      if (state.x === undefined) { state.x = pos.x; state.y = pos.y; } // size and place go together
      apply();
    };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", up);
      persist();
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", up);
  });

  // ---- keyboard: Alt+arrows on the header
  el.addEventListener("keydown", (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || sheet()) return;
    const d = ({ ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] } as Record<string, number[]>)[e.key];
    const t = e.target as Element | null;
    if (!d || !t?.closest(o.handle)) return;
    e.preventDefault();
    const p = here();
    moveTo(p.x + (d[0] ?? 0), p.y + (d[1] ?? 0));
    persist();
  });

  el.addEventListener("dblclick", (e) => {
    const t = e.target as Element | null;
    if (t?.closest(o.handle) && !t.closest(INTERACTIVE)) fp.reset();
  });

  // open/close is the panel's own business; keep the chip and the stacking in step with it
  let wasOpen = o.isOpen();
  const obs = new MutationObserver(() => {
    const open = o.isOpen();
    if (open && !wasOpen) { fp.front(); apply(); }
    wasOpen = open;
    sync();
  });
  obs.observe(el, { attributes: true, attributeFilter: ["class", "hidden"] });
  const onResize = () => apply();
  window.addEventListener("resize", onResize);

  const fp: FloatingPanel = {
    el, minButton, grip,
    front() {
      entry.order = ++seq;
      restack();
    },
    minimize() {
      state.min = true;
      apply();
      persist();
      chip.focus();
    },
    restore() {
      if (!state.min) return;
      delete state.min;
      apply();
      persist();
      fp.front();
    },
    reset() {
      state = {};
      apply();
      save(o.id, null);
    },
    minimized: () => state.min === true,
    dispose() {
      obs.disconnect();
      window.removeEventListener("resize", onResize);
      chip.remove();
      panels.delete(entry);
    },
  };
  const entry: Entry = { el, order: ++seq, escapable: o.escapable ?? true, isOpen: o.isOpen, fp };
  panels.add(entry);
  restack();
  apply();
  return fp;
}
