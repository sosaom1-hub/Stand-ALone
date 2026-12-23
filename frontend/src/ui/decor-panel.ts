/**
 * The decor catalog panel: type to search (Thai, English or a keyword), pick a category, then
 * click a card to put it in the middle of the floor or drag it onto the 3D or 2D plan.
 */
import { h } from "../lib/dom";
import { CATEGORIES, type CategoryId, type DecorEntry, searchDecor } from "../scene/decor/catalog";
import { type IconName, icon } from "./kit";
import { DECOR_MIME } from "../lib/decor-place";

export { DECOR_MIME };

const CAT_ICON: Record<CategoryId, IconName> = { plants: "leaf", storage: "archive", desks: "table", seating: "sofa", office: "lamp" };

export interface DecorPanelDeps {
  /** a picture of the model (cached data URL), or null when none can be drawn */
  thumb: (id: string) => string | null;
  onAdd: (e: DecorEntry) => void;
  /** the item being dragged, or null when the drag ends */
  onDrag: (e: DecorEntry | null) => void;
}

export function createDecorPanel(deps: DecorPanelDeps) {
  let cat: CategoryId | "" = "";
  const search = h("input", { type: "search", id: "decor-q", placeholder: "ค้นหา เช่น ต้นไม้, sofa, ตู้", autocomplete: "off",
    "aria-label": "ค้นหาของแต่ง" });
  const tabs = [{ id: "" as const, th: "ทั้งหมด" }, ...CATEGORIES].map((c) => {
    const b = h("button", { type: "button", class: "chip", "data-cat": c.id, "aria-pressed": String(c.id === cat) },
      c.id ? icon(CAT_ICON[c.id]) : null, c.th);
    b.addEventListener("click", () => { cat = c.id; render(); });
    return b;
  });
  const grid = h("div", { class: "decor-grid", role: "list" });
  const closeBtn = h("button", { type: "button", class: "fp-btn", "aria-label": "ปิดแคตตาล็อกของแต่ง", title: "ปิด" }, icon("x"));
  const el = h("div", { class: "decor-panel", id: "decor-panel", hidden: true },
    h("div", { class: "dh" }, icon("leaf"), h("b", {}, "ของแต่ง"), h("span", { class: "tools" }, closeBtn)),
    h("label", { class: "decor-search" }, icon("search"), search),
    h("div", { class: "decor-tabs", role: "group", "aria-label": "หมวดของแต่ง" }, ...tabs),
    grid,
    h("p", { class: "note" }, "คลิกเพื่อวางกลางชั้น หรือลากไปวางบนผัง · เลือกแล้วกด R หมุน · Delete ลบ · Ctrl+D ทำซ้ำ"));

  function card(e: DecorEntry): HTMLElement {
    const src = deps.thumb(e.id);
    const pic = src ? h("img", { src, alt: "", width: 72, height: 72, draggable: "false" }) : h("span", { class: "ph" }, icon(CAT_ICON[e.category], { size: 28 }));
    const b = h("button", { type: "button", class: "decor-card", draggable: "true", "data-model": e.id, role: "listitem",
      title: `${e.th} · ${e.en} — คลิกเพื่อวางกลางชั้น หรือลากไปวางบนผัง` }, pic, h("span", { class: "nm" }, e.th), h("span", { class: "en" }, e.en));
    b.addEventListener("click", () => deps.onAdd(e));
    b.addEventListener("dragstart", (ev) => {
      const dt = (ev as DragEvent).dataTransfer;
      dt?.setData(DECOR_MIME, e.id);
      if (dt) dt.effectAllowed = "copy";
      deps.onDrag(e);
    });
    b.addEventListener("dragend", () => deps.onDrag(null));
    return b;
  }

  function render(): void {
    for (const t of tabs) t.setAttribute("aria-pressed", String(t.dataset["cat"] === cat));
    const found = searchDecor(search.value, cat || undefined);
    grid.replaceChildren(...(found.length ? found.map(card)
      : [h("p", { class: "note", "data-empty": "" }, `ไม่พบของแต่งที่ตรงกับ "${search.value.trim()}"`)]));
  }

  search.addEventListener("input", render);
  search.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && search.value) { e.stopPropagation(); search.value = ""; render(); }
  });
  render();

  return {
    el,
    closeButton: closeBtn,
    focusSearch(): void { search.focus(); },
  };
}
