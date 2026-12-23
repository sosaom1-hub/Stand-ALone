import type { StatusName } from "../api/monitor";
import type { AssetType, FloorDetail, PlacedAsset } from "../api/types";
import { STATUS_TH } from "../lib/status";
import { h } from "../lib/dom";
import { uRange } from "../lib/format";
import { typeIcon } from "../lib/icons";
import { icon } from "./kit";

interface Opts { onSelect: (assetId: string) => void }

export function createAssetList({ onSelect }: Opts) {
  const search = h("input", { type: "search", placeholder: "ค้นหาชื่อ / IP / ประเภท / รหัส", "aria-label": "ค้นหาอุปกรณ์" });
  const body = h("div", { class: "alist" });
  const el = h("div", { class: "asset-list" }, h("label", { class: "search" }, icon("search"), search), body);
  let data: FloorDetail | null = null;
  let types = new Map<string, AssetType>();
  let selected: string | null = null;
  const closed = new Set<string>();
  let statuses = new Map<string, StatusName>();

  const matches = (pa: PlacedAsset, q: string) => {
    if (!q) return true;
    const a = pa.asset;
    const t = types.get(a.type_code);
    return [a.name, a.ip_address, a.asset_code, a.model, a.vendor, t?.name_th, t?.name_en]
      .some((v) => v?.toLowerCase().includes(q));
  };

  const item = (pa: PlacedAsset) => {
    const t = types.get(pa.asset.type_code);
    const p = pa.placement;
    const where = p.mode === "rack_u" && p.u_start && p.u_height ? uRange(p.u_start, p.u_start + p.u_height - 1) + " · " : "";
    const b = h("button", { class: "it", "data-id": pa.asset.id, "aria-pressed": String(pa.asset.id === selected) },
      h("span", { class: "tile", style: `--c:${t?.color ?? "#94a3b8"}`, "aria-hidden": "true" }, icon(typeIcon(pa.asset.type_code), { size: 18 })),
      h("span", { class: "nm" }, h("b", {}, pa.asset.name),
        h("small", {}, where + (t?.name_th ?? pa.asset.type_code) + (pa.asset.ip_address ? " · " + pa.asset.ip_address : ""))),
      dot(pa.asset.id));
    b.addEventListener("click", () => onSelect(pa.asset.id));
    return b;
  };

  /** monitoring status (only for devices that have a status) */
  function dot(id: string): HTMLElement | null {
    const s = statuses.get(id);
    return s ? h("i", { class: "sdot " + s, role: "img", "aria-label": `สถานะ: ${STATUS_TH[s]}`, title: STATUS_TH[s] }) : null;
  }

  const group = (key: string, title: string, items: Node[]) => {
    const d = h("details", { class: "grp", open: !closed.has(key) },
      h("summary", {}, icon("chevron-right", { className: "chev" }), h("span", { class: "gt" }, title), h("span", { class: "bd" }, String(items.length))), ...items);
    d.addEventListener("toggle", () => (d.open ? closed.delete(key) : closed.add(key)));
    return d;
  };

  function render(): void {
    if (!data) return;
    const q = search.value.trim().toLowerCase();
    const all = data.assets;
    const byContainer = new Map<string, PlacedAsset[]>();
    for (const pa of all) {
      const c = pa.placement.container_id;
      if (c) byContainer.set(c, [...(byContainer.get(c) ?? []), pa]);
    }
    for (const list of byContainer.values()) list.sort((a, b) => (b.placement.u_start ?? 0) - (a.placement.u_start ?? 0));
    const top = all.filter((pa) => pa.placement.mode === "floor");

    const entries = (pa: PlacedAsset): Node[] => {
      const kids = (byContainer.get(pa.asset.id) ?? []).filter((k) => matches(k, q));
      const self = matches(pa, q);
      if (!self && kids.length === 0) return [];
      if (!kids.length) return [item(pa)];
      return [item(pa), h("div", { class: "rack-children" }, ...kids.map(item))];
    };

    const rooms = [...data.rooms].sort((a, b) => a.name.localeCompare(b.name, "th"));
    const groups: Node[] = [];
    for (const r of rooms) {
      const nodes = top.filter((pa) => pa.placement.room_id === r.id).flatMap(entries);
      if (nodes.length) groups.push(group(r.id, r.name, nodes));
    }
    const open = top.filter((pa) => !pa.placement.room_id).flatMap(entries);
    if (open.length) groups.push(group("open", "พื้นที่ส่วนกลาง", open));
    body.replaceChildren(...(groups.length ? groups : [h("p", { class: "empty" }, q ? "ไม่พบอุปกรณ์ที่ตรงกับคำค้น" : "ยังไม่มีอุปกรณ์บนชั้นนี้")]));
  }

  search.addEventListener("input", render);

  return {
    el,
    setData(d: FloorDetail, t: Map<string, AssetType>) { data = d; types = t; render(); },
    /** asset id → status; repaints only the dots */
    setStatuses(next: Map<string, StatusName>) {
      statuses = next;
      for (const b of el.querySelectorAll<HTMLElement>(".it[data-id]")) {
        b.querySelector(".sdot")?.remove();
        const d = dot(b.dataset["id"] ?? "");
        if (d) b.append(d);
      }
    },
    setSelected(id: string | null) {
      selected = id;
      el.querySelectorAll<HTMLElement>("[data-id]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.id === id)));
      if (id) el.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView?.({ block: "nearest" });
    },
  };
}
