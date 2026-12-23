/**
 * The "อุปกรณ์" panel of the arrange mode (P6.15), in the same game style as the decor catalog:
 *  - ยังไม่ได้วาง: devices in the register that are not on any floor yet (searched on the server), this floor's
 *    imports first — click to put one near the middle, or drag it onto the 3D/2D plan;
 *  - เพิ่มใหม่: asset types as picture cards by group — click or drag to add a new device there.
 */
import type { AssetRow } from "../api/assets";
import type { AssetType } from "../api/types";
import { ASSET_MIME, DEVICE_GROUPS, type DeviceGroup, TYPE_MIME, groupOf, searchTypes, waitingFirst } from "../lib/device-place";
import { NEW_LOOKS } from "../lib/device-model";
import { h } from "../lib/dom";
import { typeIcon } from "../lib/icons";
import { icon } from "./kit";

/** a type card carries `name` when it is a second look (the copier): the new device gets that name */
export type DeviceDrag = { kind: "asset"; row: AssetRow } | { kind: "type"; type: AssetType; name?: string };
type Tab = "waiting" | "new";
const SEARCH_MS = 250;

export interface DevicePanelDeps {
  types: () => readonly AssetType[];
  /** the level of the floor on screen (imports waiting for it come first) */
  level: () => number | null;
  canAdd: boolean;
  canPlace: boolean;
  listWaiting: (q: string) => Promise<AssetRow[]>;
  thumb: (t: AssetType, name?: string) => string | null;
  onPlace: (row: AssetRow) => void;
  onAdd: (t: AssetType, name?: string) => void;
  onDrag: (d: DeviceDrag | null) => void;
}

export function createDevicePanel(deps: DevicePanelDeps) {
  let tab: Tab = deps.canPlace ? "waiting" : "new";
  let group: DeviceGroup | "" = "";
  let waiting: AssetRow[] = [];
  let loaded = false;
  let seq = 0;
  let timer = 0;

  const search = h("input", { type: "search", id: "device-q", autocomplete: "off", "aria-label": "ค้นหาอุปกรณ์" });
  const count = h("span", { class: "n" });
  const tabs = ([["waiting", "ยังไม่ได้วาง", deps.canPlace], ["new", "เพิ่มใหม่", deps.canAdd]] as const)
    .filter(([, , ok]) => ok)
    .map(([id, label]) => {
      const b = h("button", { type: "button", class: "chip", "data-tab": id, "aria-pressed": String(id === tab) },
        icon(id === "waiting" ? "package" : "plus"), label, id === "waiting" ? count : null);
      b.addEventListener("click", () => { tab = id; render(); });
      return b;
    });
  const groups = [{ id: "" as const, th: "ทั้งหมด" }, ...DEVICE_GROUPS].map((g) => {
    const b = h("button", { type: "button", class: "chip", "data-group": g.id, "aria-pressed": String(g.id === group) }, g.th);
    b.addEventListener("click", () => { group = g.id; render(); });
    return b;
  });
  const groupBar = h("div", { class: "decor-tabs", role: "group", "aria-label": "หมวดอุปกรณ์" }, ...groups);
  const body = h("div", { class: "device-body" });
  const hint = h("p", { class: "note" });
  const closeBtn = h("button", { type: "button", class: "fp-btn", "aria-label": "ปิดหน้าต่างอุปกรณ์", title: "ปิด" }, icon("x"));
  const el = h("div", { class: "decor-panel device-panel", id: "device-panel", hidden: true },
    h("div", { class: "dh" }, icon("monitor"), h("b", {}, "อุปกรณ์"), h("span", { class: "tools" }, closeBtn)),
    tabs.length > 1 ? h("div", { class: "decor-tabs device-tabs", role: "group", "aria-label": "แสดง" }, ...tabs) : null,
    h("label", { class: "decor-search" }, icon("search"), search),
    groupBar, body, hint);

  function drag(node: HTMLElement, mime: string, value: string, d: DeviceDrag): void {
    node.addEventListener("dragstart", (ev) => {
      const dt = (ev as DragEvent).dataTransfer;
      dt?.setData(mime, value);
      if (dt) dt.effectAllowed = "copyMove";
      deps.onDrag(d);
    });
    node.addEventListener("dragend", () => deps.onDrag(null));
  }

  function waitingCard(r: AssetRow): HTMLElement {
    const t = deps.types().find((x) => x.code === r.type_code);
    const here = r.start_floor !== null && r.start_floor === deps.level();
    const sub = [t?.name_th ?? r.type_code, r.asset_code, r.ip_address].filter(Boolean).join(" · ");
    const b = h("button", { type: "button", class: "device-row", draggable: "true", "data-asset": r.id, role: "listitem",
      title: `${r.name} — คลิกเพื่อวางกลางชั้น หรือลากไปวางบนผัง`, style: `--c:${t?.color ?? "#94a3b8"}` },
      h("span", { class: "ic" }, icon(typeIcon(r.type_code))),
      h("span", { class: "tx" }, h("span", { class: "nm" }, r.name), h("span", { class: "en" }, sub)),
      here ? h("span", { class: "here" }, "รอวางชั้นนี้") : null);
    b.addEventListener("click", () => deps.onPlace(r));
    drag(b, ASSET_MIME, r.id, { kind: "asset", row: r });
    return b;
  }

  /** a type to add; `look` is a second look of it (the copier), added under its own name */
  function typeCard(t: AssetType, look?: (typeof NEW_LOOKS)[number]): HTMLElement {
    const label = look?.th ?? t.name_th;
    const name = look?.newName;
    const src = deps.thumb(t, name);
    const pic = src ? h("img", { src, alt: "", width: 72, height: 72, draggable: "false" })
      : h("span", { class: "ph" }, icon(typeIcon(t.code), { size: 28 }));
    const b = h("button", { type: "button", class: "decor-card", draggable: "true", "data-type": t.code, "data-look": look?.look ?? null,
      role: "listitem", title: `${label} — คลิกเพื่อเพิ่มกลางชั้น หรือลากไปวางบนผัง` }, pic, h("span", { class: "nm" }, label));
    b.addEventListener("click", () => (name ? deps.onAdd(t, name) : deps.onAdd(t)));
    drag(b, TYPE_MIME, t.code, name ? { kind: "type", type: t, name } : { kind: "type", type: t });
    return b;
  }

  /** the type cards, each second look right after its type */
  function newCards(): HTMLElement[] {
    const words = search.value.normalize("NFC").toLowerCase().split(/\s+/u).filter(Boolean);
    const all = deps.types();
    const shown = searchTypes(all, search.value, group || undefined);
    const looks = NEW_LOOKS.filter((l) => {
      const t = all.find((x) => x.code === l.type_code && x.is_active);
      const hay = `${l.th} ${l.en} ${l.keywords}`.toLowerCase();
      return t && (!group || groupOf(t.code) === group) && words.every((w) => hay.includes(w));
    });
    const out: HTMLElement[] = [];
    for (const t of shown) {
      out.push(typeCard(t));
      for (const l of looks.filter((x) => x.type_code === t.code)) out.push(typeCard(t, l));
    }
    for (const l of looks) { // the type itself didn't match the words, the look did
      const t = all.find((x) => x.code === l.type_code);
      if (t && !shown.includes(t)) out.push(typeCard(t, l));
    }
    return out;
  }


  function render(): void {
    for (const b of tabs) b.setAttribute("aria-pressed", String(b.dataset["tab"] === tab));
    for (const b of groups) b.setAttribute("aria-pressed", String(b.dataset["group"] === group));
    count.textContent = loaded ? ` ${waiting.length}` : "";
    groupBar.hidden = tab !== "new";
    if (tab === "waiting") {
      search.placeholder = "ค้นหาชื่อ / IP / รหัส";
      hint.textContent = "อุปกรณ์ที่มีในทะเบียนแต่ยังไม่อยู่บนผัง · คลิกเพื่อวางกลางชั้น หรือลากไปวาง · เลือกแล้ว R หมุน · Delete เอาออกจากผัง";
      const list = waitingFirst(waiting, deps.level() ?? -1);
      body.className = "device-body device-list";
      body.replaceChildren(...(list.length ? list.map(waitingCard)
        : [h("p", { class: "note", "data-empty": "" }, search.value.trim()
          ? `ไม่พบอุปกรณ์ที่ยังไม่ได้วางที่ตรงกับ "${search.value.trim()}"` : "ทุกอุปกรณ์อยู่บนผังแล้ว — เพิ่มใหม่ได้ที่แท็บ \"เพิ่มใหม่\"")]));
    } else {
      search.placeholder = "ค้นหาประเภท เช่น สวิตช์, AP, PC";
      hint.textContent = "คลิกเพื่อเพิ่มกลางชั้น หรือลากไปวางบนผัง · Ctrl+D ทำซ้ำอุปกรณ์ที่เลือก";
      const found = newCards();
      body.className = "device-body decor-grid";
      body.replaceChildren(...(found.length ? found
        : [h("p", { class: "note", "data-empty": "" }, `ไม่พบประเภทที่ตรงกับ "${search.value.trim()}"`)]));
    }
  }

  async function refresh(): Promise<void> {
    if (!deps.canPlace) { render(); return; }
    const mine = ++seq;
    try {
      const rows = await deps.listWaiting(search.value.trim());
      if (mine !== seq) return; // a newer search is on its way
      waiting = rows;
      loaded = true;
    } catch { /* keep the last list */ }
    render();
  }

  search.addEventListener("input", () => {
    if (tab === "new") { render(); return; }
    clearTimeout(timer);
    timer = window.setTimeout(() => void refresh(), SEARCH_MS);
  });
  search.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && search.value) { e.stopPropagation(); search.value = ""; if (tab === "new") render(); else void refresh(); }
  });
  render();

  return { el, closeButton: closeBtn, refresh, focusSearch(): void { search.focus(); } };
}
