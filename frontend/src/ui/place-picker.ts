/**
 * The place picker in the header: "สำนักงานใหญ่ ▸ ชั้น 2 ▾" opens a list of every floor,
 * grouped by site and building, with a search box. Arrow keys move, Enter opens, Escape closes. It replaces the
 * row of floor buttons that only knew one building; the floors of the open building also sit in a strip inside
 * the scene (shell.ts).
 */
import type { Floor } from "../api/types";
import { h } from "../lib/dom";
import { icon } from "./kit";

export interface PlaceSite { id: string; name: string; buildings: { id: string; name: string; floors: Floor[] }[] }

export function createPlacePicker(o: { onPick: (f: Floor) => void }):
  { el: HTMLElement; set(sites: PlaceSite[], current: Floor | null): void; dispose(): void } {
  let sites: PlaceSite[] = [];
  let current: Floor | null = null;
  const siteLbl = h("span", { class: "pp-site" });
  const floorLbl = h("span", { class: "pp-floor" });
  const btn = h("button", { type: "button", class: "pp-btn", id: "place-btn", "aria-haspopup": "dialog", "aria-expanded": "false",
    "aria-controls": "place-pop" },
    icon("building", { size: 18 }), siteLbl, h("span", { class: "pp-sep", "aria-hidden": "true" }, "▸"), floorLbl,
    icon("chevron-down", { size: 14, className: "pp-chev" }));
  const search = h("input", { type: "search", class: "pp-search", placeholder: "ค้นหาไซต์ อาคาร ชั้น", "aria-label": "ค้นหาสถานที่",
    autocomplete: "off", role: "combobox", "aria-expanded": "true", "aria-controls": "place-list", "aria-autocomplete": "list" });
  const list = h("ul", { class: "pp-list", id: "place-list", role: "listbox", "aria-label": "สถานที่" });
  const empty = h("p", { class: "pp-empty", hidden: true }, "ไม่พบสถานที่");
  const pop = h("div", { class: "pp-pop", id: "place-pop", role: "dialog", "aria-label": "เลือกสถานที่", hidden: true }, search, list, empty);
  const el = h("div", { class: "pp" }, btn, pop);

  let options: { li: HTMLElement; floor: Floor }[] = [];
  let active = -1;
  const multiBuilding = () => sites.some((s) => s.buildings.length > 1);

  function label(): void {
    const site = sites.find((s) => s.buildings.some((b) => b.floors.some((f) => f.id === current?.id)));
    const bld = site?.buildings.find((b) => b.floors.some((f) => f.id === current?.id));
    siteLbl.textContent = site ? site.name + (bld && multiBuilding() ? " · " + bld.name : "") : "สถานที่";
    floorLbl.textContent = current?.name ?? "เลือกชั้น";
    btn.setAttribute("aria-label", `สถานที่: ${siteLbl.textContent} ${floorLbl.textContent}`);
  }

  function build(): void {
    const q = search.value.trim().toLowerCase();
    const rows: HTMLElement[] = [];
    options = [];
    for (const s of sites) {
      const siteHit = s.name.toLowerCase().includes(q);
      const groups = s.buildings.map((b) => {
        const bHit = siteHit || b.name.toLowerCase().includes(q);
        return { b, floors: b.floors.filter((f) => bHit || f.name.toLowerCase().includes(q)) };
      }).filter((g) => g.floors.length);
      if (!groups.length) continue;
      rows.push(h("li", { class: "pp-gh", role: "presentation" }, s.name));
      for (const g of groups) {
        if (s.buildings.length > 1) rows.push(h("li", { class: "pp-bh", role: "presentation" }, g.b.name));
        for (const f of g.floors) {
          const li = h("li", { class: "pp-opt", role: "option", id: `pp-o-${f.id}`, "aria-selected": String(f.id === current?.id) }, f.name);
          li.addEventListener("mousedown", (e) => e.preventDefault()); // keep the focus in the search box
          li.addEventListener("click", () => pick(f));
          options.push({ li, floor: f });
          rows.push(li);
        }
      }
    }
    list.replaceChildren(...rows);
    empty.hidden = options.length > 0;
    move(Math.max(0, options.findIndex((x) => x.floor.id === current?.id)));
  }

  function move(i: number): void {
    if (!options.length) { active = -1; search.removeAttribute("aria-activedescendant"); return; }
    active = (i + options.length) % options.length;
    options.forEach((x, n) => x.li.classList.toggle("on", n === active));
    const li = options[active]?.li;
    if (li) { search.setAttribute("aria-activedescendant", li.id); li.scrollIntoView?.({ block: "nearest" }); }
  }

  function open(): void {
    pop.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    search.value = "";
    build();
    search.focus();
    document.addEventListener("pointerdown", outside, true);
  }
  function close(focus: boolean): void {
    if (pop.hidden) return;
    pop.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside, true);
    if (focus) btn.focus();
  }
  function outside(e: Event): void { if (!el.contains(e.target as Node)) close(false); }
  function pick(f: Floor): void {
    close(true);
    if (f.id !== current?.id) o.onPick(f);
  }

  btn.addEventListener("click", () => (pop.hidden ? open() : close(true)));
  search.addEventListener("input", build);
  search.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); move(active + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(active - 1); }
    else if (e.key === "Home" && options.length) { e.preventDefault(); move(0); }
    else if (e.key === "End" && options.length) { e.preventDefault(); move(options.length - 1); }
    else if (e.key === "Enter") { e.preventDefault(); const x = options[active]; if (x) pick(x.floor); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
  });
  pop.addEventListener("keydown", (e) => { if (e.key === "Tab") close(false); }); // leaving the picker closes it

  label();
  return {
    el,
    set(s, c) { sites = s; current = c; label(); if (!pop.hidden) build(); },
    dispose: () => document.removeEventListener("pointerdown", outside, true),
  };
}

/** Group buildings by their site, in the sites' order; a building whose site is unknown goes under head office. */
export function placesFrom(buildings: { id: string; name: string; floors: Floor[]; site_id?: string }[],
  siteList: { id: string; name: string; status?: string }[], hqId: string, hqName = "สำนักงานใหญ่"): PlaceSite[] {
  const known = siteList.length ? siteList : [{ id: hqId, name: hqName }];
  const out: PlaceSite[] = known.map((s) => ({ id: s.id, name: s.name, buildings: [] }));
  const hq = out.find((s) => s.id === hqId) ?? (out[0] as PlaceSite);
  for (const b of buildings) {
    if (!b.floors.length) continue;
    const s = out.find((x) => x.id === (b.site_id ?? hqId)) ?? hq;
    s.buildings.push({ id: b.id, name: b.name, floors: [...b.floors].sort((x, y) => y.level - x.level) });
  }
  return out.filter((s) => s.buildings.length);
}
