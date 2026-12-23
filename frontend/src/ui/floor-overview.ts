/**
 * Sidebar "ภาพรวม": the open floor at a glance, built to be read in one look.
 *  1. a health card: a ring of the status mix with the device count, one headline that says what matters
 *     ("ล่ม 2 เครื่อง" / "ปกติทุกเครื่องที่ตรวจ" / "ยังไม่ได้ตั้งการตรวจ"), how many are checked, and when the data is from;
 *  2. status tiles (worst first; empty ones fade; a tile opens the list of its devices — a name takes you there);
 *  3. this floor's open alerts; 4. counts by type with bars; 5. a link to the full dashboard.
 * Status colours always come with their words (never colour alone).
 */
import type { Alert, MonitorHealth, StatusView } from "../api/monitor";
import type { AssetType, FloorDetail } from "../api/types";
import { h } from "../lib/dom";
import { type FloorSummary, STATUS_ORDER, type StatusKey, summarize } from "../lib/floor-summary";
import { typeIcon } from "../lib/icons";
import { STATUS_TH } from "../lib/status";
import { s } from "../lib/svg";
import { icon } from "./kit";

export interface FloorOverviewDeps {
  types: () => Map<string, AssetType>;
  onSelect: (assetId: string) => void;
  onAlerts: () => void;
  /** omitted when the user may not open the dashboard */
  onDashboard?: () => void;
}

const TYPES_SHOWN = 6;
/** short names that fit a tile (the full one is the tile's title) */
const TILE_TH: Record<StatusKey, string> = { down: "ล่ม", warn: "เตือน", ok: "ปกติ", nodata: "ไม่มีข้อมูล", maintenance: "ปรับปรุง", unmonitored: "ยังไม่ตั้งตรวจ" };
const time = (d: Date) => d.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

/** the one sentence at the top, and its tone */
function headline(sm: FloorSummary): { tone: StatusKey | "none"; title: string; sub: string } {
  const n = (k: StatusKey) => sm.byStatus[k].length;
  const checked = sm.devices - n("unmonitored");
  const of = `ตรวจอยู่ ${checked} จาก ${sm.devices} เครื่อง`;
  if (sm.devices === 0) return { tone: "none", title: "ยังไม่มีอุปกรณ์บนชั้นนี้", sub: "วางอุปกรณ์ได้ในโหมดจัดวาง" };
  if (n("down")) return { tone: "down", title: `ล่ม ${n("down")} เครื่อง`, sub: n("warn") ? `และเตือน ${n("warn")} เครื่อง · ${of}` : of };
  if (n("warn")) return { tone: "warn", title: `เตือน ${n("warn")} เครื่อง`, sub: of };
  if (checked === 0) return { tone: "unmonitored", title: "ยังไม่ได้ตั้งการตรวจ", sub: "ตั้งได้ที่แท็บ \"การตรวจ\" ในรายละเอียดอุปกรณ์" };
  if (n("nodata")) return { tone: "nodata", title: `ไม่มีข้อมูล ${n("nodata")} เครื่อง`, sub: of };
  return { tone: "ok", title: "ปกติทุกเครื่องที่ตรวจ", sub: of };
}

/** the status mix as a ring: one arc per status in order, a small gap between arcs */
function ring(sm: FloorSummary): SVGSVGElement {
  const R = 40, C = 2 * Math.PI * R, GAP = 2.5;
  const svg = s("svg", { viewBox: "0 0 100 100", class: "fo-ring", "aria-hidden": "true" });
  svg.append(s("circle", { cx: 50, cy: 50, r: R, class: "track" }));
  const parts = STATUS_ORDER.map((k) => ({ k, n: sm.byStatus[k].length })).filter((p) => p.n > 0);
  let at = 0;
  for (const p of parts) {
    const len = (p.n / Math.max(1, sm.devices)) * C;
    const gap = parts.length > 1 ? GAP : 0;
    svg.append(s("circle", { cx: 50, cy: 50, r: R, class: `arc st-${p.k}`, "stroke-dasharray": `${Math.max(0.01, len - gap)} ${C}`,
      "stroke-dashoffset": String(-at), transform: "rotate(-90 50 50)" }));
    at += len;
  }
  return svg;
}

export function createFloorOverview(deps: FloorOverviewDeps) {
  const el = h("div", { class: "fo" });
  /** status tiles that are open; null until the first data (problems open by default) */
  let open: Set<StatusKey> | null = null;
  let allTypes = false;
  let last: Parameters<typeof update> | null = null;
  const again = () => { if (last) update(...last); };

  function update(d: FloorDetail, statuses: readonly StatusView[], alerts: readonly Alert[], monitor: MonitorHealth | null, at: Date): void {
    last = [d, statuses, alerts, monitor, at];
    const sm = summarize(d, statuses, alerts);
    open ??= new Set(STATUS_ORDER.filter((k) => (k === "down" || k === "warn") && sm.byStatus[k].length));
    const names = new Map(d.assets.map((a) => [a.asset.id, a.asset]));
    const types = deps.types();
    const hl = headline(sm);

    // 1. health card
    const hero = h("section", { class: "fo-hero", "data-tone": hl.tone },
      h("div", { class: "fo-ring-wrap" }, ring(sm), h("div", { class: "fo-ring-n" }, h("b", {}, String(sm.devices)), h("span", {}, "อุปกรณ์"))),
      h("div", { class: "fo-hero-tx" },
        h("h3", {}, d.floor.name),
        h("p", { class: "fo-title" }, hl.title),
        h("p", { class: "fo-sub" }, hl.sub)),
      h("p", { class: "fo-meta" },
        monitor ? h("span", { class: "fo-mon", "data-alive": String(monitor.alive) }, h("i", { "aria-hidden": "true" }),
          monitor.alive ? "ตัวตรวจทำงานอยู่" : "ตัวตรวจหยุดทำงาน — สถานะอาจไม่เป็นปัจจุบัน") : "",
        h("span", {}, `ข้อมูล ณ ${time(at)}`)));

    // 2. status tiles + the devices of the open ones
    const tiles = STATUS_ORDER.map((k) => {
      const n = sm.byStatus[k].length;
      const expanded = n > 0 && open?.has(k) === true;
      const b = h("button", { type: "button", class: "fo-tile", "data-status": k, "aria-expanded": String(expanded), disabled: n === 0,
        title: n ? `${STATUS_TH[k]} ${n} เครื่อง — กดเพื่อดูรายชื่อ` : `${STATUS_TH[k]}: ไม่มี` },
        h("span", { class: "fo-tile-top" }, h("span", { class: `dot st-${k}`, "aria-hidden": "true" }), h("span", { class: "lbl" }, TILE_TH[k])),
        h("b", {}, String(n)));
      b.addEventListener("click", () => {
        if (!open) return;
        if (open.has(k)) open.delete(k); else open.add(k);
        again();
      });
      return b;
    });
    const lists = STATUS_ORDER.filter((k) => open?.has(k) && sm.byStatus[k].length).map((k) =>
      h("div", { class: "fo-list" }, h("p", { class: "fo-list-h" }, h("span", { class: `dot st-${k}`, "aria-hidden": "true" }), `${STATUS_TH[k]} · ${sm.byStatus[k].length}`),
        h("ul", {}, ...sm.byStatus[k].map((id) => {
          const a = names.get(id);
          const item = h("button", { type: "button", "data-id": id }, icon(typeIcon(a?.type_code ?? "other")), h("span", {}, a?.name ?? id),
            icon("chevron-right", { className: "chev" }));
          item.addEventListener("click", () => deps.onSelect(id));
          return h("li", {}, item);
        }))));

    // 3. alerts on this floor
    let alertBox: HTMLElement | null = null;
    if (sm.alerts.length) {
      const all = h("button", { type: "button", class: "k-btn", "data-size": "sm" }, icon("bell"), "ดูแจ้งเตือน");
      all.addEventListener("click", deps.onAlerts);
      alertBox = h("section", { class: "fo-alerts", "data-alerts": "" },
        h("p", { class: "fo-sec-h" }, icon("alert"), `แจ้งเตือนที่เปิดอยู่ ${sm.alerts.length}`),
        h("ul", {}, ...sm.alerts.slice(0, 3).map((a) => h("li", {}, h("b", {}, a.asset_name), h("span", {}, a.title)))),
        all);
    }

    // 4. by type
    const max = Math.max(1, ...sm.byType.map((t) => t.count));
    const shown = allTypes ? sm.byType : sm.byType.slice(0, TYPES_SHOWN);
    const typeRows = shown.map((t) => {
      const ty = types.get(t.code);
      return h("li", { "data-type-row": t.code, style: `--c:${ty?.color ?? "#94a3b8"}` },
        h("span", { class: "fo-ty-ic" }, icon(typeIcon(t.code))),
        h("span", { class: "fo-ty-main" },
          h("span", { class: "fo-ty-row" }, h("span", { class: "nm" }, ty?.name_th ?? t.code), h("b", {}, String(t.count))),
          h("span", { class: "fo-bar", "aria-hidden": "true" }, h("i", { style: `width:${Math.max(4, (t.count / max) * 100)}%` }))));
    });
    let more: HTMLElement | null = null;
    if (sm.byType.length > TYPES_SHOWN) {
      more = h("button", { type: "button", class: "fo-more", "aria-expanded": String(allTypes) },
        allTypes ? "แสดงน้อยลง" : `ดูทั้งหมด ${sm.byType.length} ประเภท`);
      more.addEventListener("click", () => { allTypes = !allTypes; again(); });
    }
    const typesCard = typeRows.length ? h("section", { class: "fo-types" },
      h("p", { class: "fo-sec-h" }, "ตามประเภท", h("span", { class: "n" }, `${sm.byType.length} ประเภท`)),
      h("ul", {}, ...typeRows), more) : null;

    // 5. the full dashboard
    let dash: HTMLElement | null = null;
    if (deps.onDashboard) {
      dash = h("button", { type: "button", class: "k-btn fo-dash", id: "fo-dashboard", "data-variant": "primary" }, icon("dashboard"), "เปิดภาพรวมทั้งหมด");
      dash.addEventListener("click", deps.onDashboard);
    }

    el.replaceChildren(...[hero,
      h("section", { class: "fo-status", "aria-label": "อุปกรณ์ตามสถานะ" }, h("div", { class: "fo-tiles" }, ...tiles), ...lists),
      alertBox, typesCard, dash].filter((x): x is HTMLElement => x !== null));
  }

  return { el, update };
}
