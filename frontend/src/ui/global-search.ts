/**
 * Search across floors in the header (Task 16). Type a name, asset code, serial number, IP or hostname;
 * pick a result to go to its floor with the device in view. Pages and modules are found in the same box (Q17):
 * they are matched here, on every key, and listed above the devices, which the server sends a moment later.
 * A WAI-ARIA combobox: ↑/↓ move, Enter picks, Esc closes then clears; Ctrl+K or / jumps here from anywhere.
 */
import type { SearchHit } from "../api/search";
import { h } from "../lib/dom";
import { typeIcon } from "../lib/icons";
import { isTyping } from "../scene/camera";
import { icon } from "./kit";
import { type NavTarget, matchTargets } from "./nav-targets";

const WAIT_MS = 200;
/** UX.36: a Mac user reads ⌘K (the handler already takes metaKey); checked once, the platform does not change */
export const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const KEYS = MAC ? "⌘K" : "Ctrl+K";
/** the server refuses longer questions (422) */
const MAX_LEN = 100;
const FIELD_TH: Record<string, string> = {
  asset_code: "รหัส", serial_no: "S/N", ip_address: "IP", hostname: "ชื่อเครื่อง", service_tag: "Service tag", model: "รุ่น", mac_address: "MAC",
};

export interface GlobalSearchDeps {
  find: (q: string) => Promise<SearchHit[]>;
  onPick: (hit: SearchHit) => void;
  /** pages, sections and floors this user may open (asked on each key, so it follows floors added since) */
  targets?: () => readonly NavTarget[];
  onGo?: (t: NavTarget) => void;
}

type Item = { kind: "page"; t: NavTarget } | { kind: "asset"; hit: SearchHit };

let seq = 0;

export function createGlobalSearch(deps: GlobalSearchDeps) {
  const id = `gs-${++seq}`;
  const input = h("input", { type: "search", id: "global-search", role: "combobox", "aria-expanded": "false",
    "aria-controls": `${id}-list`, "aria-autocomplete": "list", autocomplete: "off", spellcheck: "false", maxlength: String(MAX_LEN),
    placeholder: deps.targets ? "ค้นหาอุปกรณ์ หรือหน้า เช่น รายงาน, ชั้น 2" : "ค้นหาอุปกรณ์ทุกชั้น: ชื่อ / รหัส / S/N / IP",
    "aria-label": deps.targets ? "ค้นหาอุปกรณ์ทุกชั้น หรือหน้าในระบบ" : "ค้นหาอุปกรณ์ทุกชั้น",
    title: deps.targets ? `ค้นหาอุปกรณ์ (ชื่อ / รหัส / S/N / IP) หรือหน้าในระบบ (${KEYS})` : `ค้นหาอุปกรณ์ทุกชั้น (${KEYS})` });
  const list = h("ul", { class: "gs-list", id: `${id}-list`, role: "listbox", "aria-label": "ผลการค้นหา", hidden: true });
  const el = h("div", { class: "gs" }, h("label", { class: "gs-box" }, icon("search"), input, h("kbd", { class: "gs-kbd" }, MAC ? "⌘K" : "Ctrl K")), list);

  let hits: SearchHit[] = [];
  let pages: NavTarget[] = [];
  let items: Item[] = [];
  let devicesAsked = false;
  let active = -1;
  let timer = 0;
  let asked = 0;

  function open(on: boolean): void {
    list.hidden = !on;
    input.setAttribute("aria-expanded", String(on));
    if (!on) input.removeAttribute("aria-activedescendant");
  }

  function where(x: SearchHit): string {
    const site = x.site_name ? x.site_name + " · " : ""; // only devices away from head office say where
    if (x.placed) return site + [x.floor_name ?? (x.floor_level ? `ชั้น ${x.floor_level}` : ""), x.room_name].filter(Boolean).join(" · ");
    return site + (x.start_floor ? `ยังไม่ได้วาง (รอชั้น ${x.start_floor})` : "ยังไม่ได้วาง");
  }

  function matchedText(x: SearchHit): string | null {
    const label = FIELD_TH[x.matched]; // a name match is already the line above: show the code instead
    return label ? `${label} ${x.matched_value}` : x.asset_code ? `รหัส ${x.asset_code}` : null;
  }

  function setActive(i: number): void {
    active = Math.max(0, Math.min(items.length - 1, i));
    const opts = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
    opts.forEach((o, j) => o.setAttribute("aria-selected", String(j === active)));
    const opt = opts[active];
    if (opt?.id) { input.setAttribute("aria-activedescendant", opt.id); opt.scrollIntoView?.({ block: "nearest" }); }
  }

  function option(it: Item, i: number): HTMLElement {
    const li = it.kind === "page"
      ? h("li", { role: "option", id: `${id}-o${i}`, class: "gs-opt gs-page", "data-kind": "page", "aria-selected": "false" },
        h("span", { class: "gs-ic" }, icon(it.t.icon)),
        h("span", { class: "gs-tx" }, h("span", { class: "gs-nm" }, it.t.label), h("span", { class: "gs-sub" }, it.t.hint || "ไปที่หน้านี้")),
        h("span", { class: "gs-go", "aria-hidden": "true" }, icon("arrow-right", { size: 14 })))
      : (() => {
        const x = it.hit;
        const m = matchedText(x);
        return h("li", { role: "option", id: `${id}-o${i}`, class: "gs-opt" + (x.placed ? "" : " waiting"), "data-kind": "asset", "aria-selected": "false" },
          h("span", { class: "gs-ic" }, icon(typeIcon(x.type_code))),
          h("span", { class: "gs-tx" }, h("span", { class: "gs-nm" }, x.name), h("span", { class: "gs-sub" }, ...(m ? [h("span", { class: "gs-m" }, m), " · "] : []), where(x))));
      })();
    li.addEventListener("mousedown", (e) => { e.preventDefault(); pick(i); }); // before the input loses focus
    li.addEventListener("mousemove", () => { if (active !== i) setActive(i); });
    return li;
  }

  function render(q: string): void {
    items = [...pages.map((t): Item => ({ kind: "page", t })), ...hits.map((hit): Item => ({ kind: "asset", hit }))];
    if (!items.length) {
      if (!devicesAsked) { list.replaceChildren(); active = -1; open(false); return; } // the devices are still on their way
      list.replaceChildren(h("li", { class: "gs-empty", "data-empty": "", role: "presentation" },
        deps.targets ? `ไม่พบอุปกรณ์หรือหน้าที่ตรงกับ "${q}"` : `ไม่พบอุปกรณ์ที่ตรงกับ "${q}"`));
      active = -1;
      open(true);
      return;
    }
    const group = (label: string) => h("li", { class: "gs-group", role: "presentation" }, label);
    const rows: HTMLElement[] = [];
    items.forEach((it, i) => {
      if (deps.targets && (i === 0 || items[i - 1]?.kind !== it.kind)) rows.push(group(it.kind === "page" ? "หน้า / โมดูล" : "อุปกรณ์"));
      rows.push(option(it, i));
    });
    list.replaceChildren(...rows);
    open(true);
    setActive(0);
  }

  async function ask(q: string): Promise<void> {
    const mine = ++asked;
    try {
      const found = await deps.find(q);
      if (mine !== asked || input.value.trim() !== q) return; // a newer question is on its way
      hits = found;
      devicesAsked = true;
      render(q);
    } catch { /* keep what is shown */ }
  }

  function pick(i: number): void {
    const x = items[i];
    if (!x) return;
    input.value = "";
    hits = [];
    pages = [];
    items = [];
    asked++;
    clearTimeout(timer);
    open(false);
    input.blur();
    if (x.kind === "page") deps.onGo?.(x.t);
    else deps.onPick(x.hit);
  }

  input.addEventListener("input", () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (!q) { asked++; hits = []; pages = []; items = []; open(false); return; }
    pages = deps.targets ? matchTargets(q, deps.targets()) : [];
    hits = [];
    devicesAsked = false;
    render(q);
    timer = window.setTimeout(() => void ask(q), WAIT_MS);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (list.hidden && items.length) open(true);
      e.preventDefault();
      setActive(active + (e.key === "ArrowDown" ? 1 : -1));
    } else if (e.key === "Enter") {
      if (active >= 0) { e.preventDefault(); pick(active); }
    } else if (e.key === "Escape") {
      e.stopPropagation();
      if (!list.hidden) open(false);
      else { input.value = ""; hits = []; pages = []; items = []; asked++; }
    }
  });
  input.addEventListener("blur", () => open(false));
  input.addEventListener("focus", () => { if (items.length && input.value.trim()) open(true); });

  const onKey = (e: KeyboardEvent): void => {
    const k = e.key.toLowerCase();
    const shortcut = ((e.ctrlKey || e.metaKey) && k === "k") || (e.key === "/" && !e.ctrlKey && !e.metaKey && !isTyping(e.target));
    if (!shortcut || !el.isConnected || document.querySelector("dialog[open]")) return;
    e.preventDefault();
    input.focus();
    input.select();
  };
  document.addEventListener("keydown", onKey);

  return { el, focus: () => input.focus(), dispose: () => document.removeEventListener("keydown", onKey) };
}
