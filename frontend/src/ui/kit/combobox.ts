/**
 * A type-to-search select (WAI-ARIA combobox, the pattern of global-search.ts): typing suggests the options whose
 * label holds the text anywhere (Thai or Latin, any case); ↑/↓ move, Enter picks, Esc closes; the mouse picks too.
 * The value is only ever a picked option: empty text clears it, other text goes back to the pick on blur
 * (with `allowFree`, other text stays as typed and the value is cleared: a name that is not in the list).
 * `options` is read each time the list opens, so it can depend on another field.
 */
import { h } from "../../lib/dom";

export interface ComboOption { value: string; label: string }
export interface Combobox {
  el: HTMLElement; readonly value: string | null; readonly text: string;
  set(value: string | null, notify?: boolean): void; setText(text: string): void;
}

let seq = 0;

export function combobox(o: { name: string; label: string; placeholder?: string; options: () => ComboOption[];
  onPick?: (value: string | null) => void; allowFree?: boolean }): Combobox {
  const id = `cb-${++seq}`;
  const input = h("input", { type: "text", name: o.name, class: "k-control", role: "combobox", "aria-label": o.label,
    "aria-expanded": "false", "aria-controls": `${id}-list`, "aria-autocomplete": "list", autocomplete: "off",
    placeholder: o.placeholder ?? "พิมพ์เพื่อค้นหา" }) as HTMLInputElement;
  const list = h("ul", { class: "k-combo-list", id: `${id}-list`, role: "listbox", "aria-label": o.label, hidden: true });
  const el = h("div", { class: "k-combo" }, input, list);
  let value: string | null = null;
  let shown: ComboOption[] = [];
  let active = -1;

  const labelOf = (v: string | null) => o.options().find((x) => x.value === v)?.label ?? "";
  const open = (on: boolean) => {
    list.hidden = !on;
    input.setAttribute("aria-expanded", String(on));
    if (!on) { active = -1; input.removeAttribute("aria-activedescendant"); }
  };
  function draw(): void {
    const q = input.value.trim().toLowerCase();
    shown = o.options().filter((x) => !q || x.label.toLowerCase().includes(q));
    active = -1;
    input.removeAttribute("aria-activedescendant");
    list.replaceChildren(...(shown.length ? shown.map((x, i) => {
      const li = h("li", { role: "option", id: `${id}-o${i}`, class: "k-combo-opt", "aria-selected": "false" }, x.label);
      li.addEventListener("mousedown", (e) => e.preventDefault()); // keep the focus in the box
      li.addEventListener("click", () => pick(x));
      return li;
    }) : [h("li", { class: "k-combo-none", role: "presentation" }, "ไม่พบที่ค้นหา")]));
    open(true);
  }
  function setActive(i: number): void {
    const opts = [...list.querySelectorAll<HTMLElement>("[role=option]")];
    if (!opts.length) return;
    active = (i + opts.length) % opts.length;
    opts.forEach((x, k) => x.setAttribute("aria-selected", String(k === active)));
    const at = opts[active];
    if (at) { input.setAttribute("aria-activedescendant", at.id); at.scrollIntoView?.({ block: "nearest" }); }
  }
  function set(v: string | null, notify = false): void {
    value = v;
    input.value = labelOf(v);
    if (notify) o.onPick?.(v);
  }
  function pick(x: ComboOption): void {
    open(false);
    set(x.value, true);
  }

  input.addEventListener("input", draw);
  input.addEventListener("focus", draw);
  input.addEventListener("blur", () => {
    open(false);
    if (!input.value.trim()) { if (value !== null) set(null, true); }
    else if (!o.allowFree) input.value = labelOf(value); // only a pick counts
    else if (input.value !== labelOf(value) && value !== null) { value = null; o.onPick?.(null); } // typed over the pick
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (list.hidden) draw();
      setActive(active + (e.key === "ArrowDown" ? 1 : -1));
    } else if (e.key === "Enter" && !list.hidden) {
      e.preventDefault(); // pick, don't submit the form
      const x = shown[active] ?? (shown.length === 1 ? shown[0] : undefined);
      if (x) pick(x);
    } else if (e.key === "Escape" && !list.hidden) {
      e.preventDefault(); // close the list, not the dialog around it
      e.stopPropagation();
      open(false);
    }
  });
  return { el, get value() { return value; }, get text() { return input.value.trim(); }, set,
    setText: (t: string) => { value = null; input.value = t; } };
}
