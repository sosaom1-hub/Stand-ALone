/** Base components. Every one handles its states (hover/focus/active/disabled/loading/error) in kit.css. */
import { h } from "../../lib/dom";
import { type IconName, icon } from "./icon";

export { icon, type IconName } from "./icon";
export { combobox, type ComboOption, type Combobox } from "./combobox";
export { multiSelect, type MultiOption, type MultiSelect } from "./multi-select";

type Variant = "primary" | "secondary" | "ghost" | "danger";
let seq = 0;
const uid = (p: string) => `${p}-${++seq}`;

export type KButton = HTMLButtonElement & { setLoading(on: boolean): void };

export function button(o: {
  label: string; icon?: IconName; variant?: Variant; size?: "sm" | "md"; type?: "button" | "submit";
  disabled?: boolean; onClick?: (e: MouseEvent) => void; id?: string; title?: string;
}): KButton {
  const b = h("button", { type: o.type ?? "button", class: "k-btn", "data-variant": o.variant ?? "secondary",
    "data-size": o.size ?? "md", id: o.id, title: o.title, disabled: o.disabled }) as KButton;
  if (o.icon) b.append(icon(o.icon));
  b.append(h("span", { class: "k-btn-label" }, o.label));
  if (o.onClick) b.addEventListener("click", (e) => { if (!b.disabled) o.onClick?.(e); });
  b.setLoading = (on: boolean) => {
    b.disabled = on;
    b.classList.toggle("is-loading", on);
    if (on) b.setAttribute("aria-busy", "true");
    else b.removeAttribute("aria-busy");
  };
  return b;
}

export type KIconButton = HTMLButtonElement & { setPressed(on: boolean): void };

/** Icon-only button: the label becomes its accessible name and tooltip. */
export function iconButton(o: {
  icon: IconName; label: string; pressed?: boolean; onClick?: (e: MouseEvent) => void; id?: string; variant?: Variant;
}): KIconButton {
  const b = h("button", { type: "button", class: "k-ibtn", "data-variant": o.variant ?? "ghost", "aria-label": o.label,
    title: o.label, id: o.id }) as KIconButton;
  b.append(icon(o.icon, { size: 18 }));
  if (o.pressed !== undefined) b.setAttribute("aria-pressed", String(o.pressed));
  if (o.onClick) b.addEventListener("click", o.onClick);
  b.setPressed = (on: boolean) => b.setAttribute("aria-pressed", String(on));
  return b;
}

/** A small set of mutually exclusive choices (radio group with roving focus). */
export function segmented<T extends string>(o: {
  label: string; value: T; options: { value: T; label: string; icon?: IconName; id?: string; title?: string }[];
  onChange: (v: T) => void;
}) {
  const el = h("div", { class: "k-seg", role: "radiogroup", "aria-label": o.label });
  const btns = o.options.map((opt) => {
    const b = h("button", { type: "button", role: "radio", class: "k-seg-opt", "data-value": opt.value, id: opt.id, title: opt.title });
    if (opt.icon) b.append(icon(opt.icon));
    b.append(opt.label);
    b.addEventListener("click", () => choose(opt.value, true));
    b.addEventListener("keydown", (e) => {
      const k = e.key;
      if (k !== "ArrowRight" && k !== "ArrowLeft" && k !== "ArrowDown" && k !== "ArrowUp") return;
      e.preventDefault();
      const i = o.options.findIndex((x) => x.value === opt.value);
      const next = o.options[(i + (k === "ArrowRight" || k === "ArrowDown" ? 1 : -1) + o.options.length) % o.options.length];
      if (next) { choose(next.value, true); btns.find((x) => x.dataset["value"] === next.value)?.focus(); }
    });
    return b;
  });
  el.append(...btns);
  function paint(v: T): void {
    for (const b of btns) {
      const on = b.dataset["value"] === v;
      b.setAttribute("aria-checked", String(on));
      b.tabIndex = on ? 0 : -1;
    }
  }
  function choose(v: T, fire: boolean): void {
    paint(v);
    if (fire) o.onChange(v);
  }
  paint(o.value);
  return { el, set: (v: T) => choose(v, false) };
}

/** Label + control + hint + error, wired for screen readers. */
export function field(o: { label: string; control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement; hint?: string; required?: boolean }) {
  const c = o.control;
  if (!c.id) c.id = uid("f");
  c.classList.add("k-control");
  if (o.required) c.required = true; // the form sets novalidate: checkFields() speaks Thai instead of the browser bubble
  const hint = o.hint ? h("p", { class: "k-hint", id: uid("hint") }, o.hint) : null;
  const err = h("p", { class: "k-error", id: uid("err"), role: "alert", hidden: true });
  const describe = () => c.setAttribute("aria-describedby", [hint?.id, err.hidden ? null : err.id].filter(Boolean).join(" "));
  describe();
  const label = h("label", { for: c.id }, o.label,
    o.required ? h("span", { class: "k-req", "aria-hidden": "true" }, "*") : null,
    o.required ? h("span", { class: "sr-only" }, " (จำเป็น)") : null);
  const el = h("div", { class: "k-field" }, label, c, hint, err);
  const setError = (msg: string | null): void => {
    err.textContent = msg ?? "";
    err.hidden = !msg;
    if (msg) c.setAttribute("aria-invalid", "true");
    else c.removeAttribute("aria-invalid");
    describe();
  };
  const missing = (): boolean => !!o.required && !c.value.trim();
  const msg = `${c instanceof HTMLSelectElement ? "ต้องเลือก" : "ต้องระบุ"}${o.label}`;
  if (o.required) for (const ev of ["input", "change"]) c.addEventListener(ev, () => { if (err.textContent === msg && !missing()) setError(null); });
  return {
    el,
    control: c,
    setError,
    /** A required field left empty shows "ต้องระบุ…" / "ต้องเลือก…" under itself; returns false then. */
    check(): boolean {
      if (missing()) { setError(msg); return false; }
      if (err.textContent === msg) setError(null);
      return true;
    },
  };
}

/** Checks every field (all errors shown at once) and focuses the first one that is wrong. */
export function checkFields(fields: { check(): boolean; control: HTMLElement }[]): boolean {
  const bad = fields.filter((f) => !f.check());
  bad[0]?.control.focus();
  return !bad.length;
}

/** Empty state that tells the user what to do next. */
export function emptyState(o: { icon: IconName; title: string; body: string; action?: { label: string; onClick: () => void; icon?: IconName } }): HTMLElement {
  return h("div", { class: "k-empty" },
    h("span", { class: "k-empty-icon" }, icon(o.icon, { size: 22 })),
    h("h3", {}, o.title),
    o.body ? h("p", {}, o.body) : null,
    o.action ? button({ label: o.action.label, icon: o.action.icon ?? "plus", variant: "primary", size: "sm", onClick: o.action.onClick }) : null);
}

/** Placeholder lines while content loads (instead of a spinner in the content). */
export function skeleton(lines = 3): HTMLElement {
  const el = h("div", { class: "k-skel", "aria-busy": "true", "aria-label": "กำลังโหลด" });
  for (let i = 0; i < lines; i++) el.append(h("span", { class: "k-skel-line", style: `--w:${[92, 76, 84, 60][i % 4]}%` }));
  return el;
}
