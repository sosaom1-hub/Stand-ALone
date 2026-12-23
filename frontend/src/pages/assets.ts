/**
 * "อุปกรณ์ทั้งหมด": every asset in one table — search, filter chips kept in the URL,
 * sort, pages, edit in place (409 = someone changed it first), select many for bulk changes or CSV,
 * and "+ เพิ่มทรัพย์สิน" in a floating panel. The API checks every permission again.
 * All values from the database are set as text.
 */
import { type AssetRow, type BulkSet, type Department, type MonitorStatus, assetsApi } from "../api/assets";
import type { User } from "../api/auth";
import { ApiError, errText } from "../api/client";
import { downloadLabels } from "../api/labels";
import { type ReportParams, downloadReport } from "../api/reports";
import { floorsApi } from "../api/floors";
import { searchApi } from "../api/search";
import { HQ_ID, type Site, sitesApi } from "../api/sites";
import type { Asset, AssetType, Floor } from "../api/types";
import { h } from "../lib/dom";
import { IS_ASSET, LIFECYCLE, LIFECYCLE_TONE, TYPE_CATEGORY, byWhen, dateOnly } from "../lib/format";
import { typeIcon } from "../lib/icons";
import { can } from "../lib/perm";
import { STATUS_TH } from "../lib/status";
import { EMPTY, type FilterKey, type Filters, activeFilters, apiQuery, fromSearch, toSearch } from "../lib/table-query";
import { createDrawer } from "../ui/drawer";
import { type MultiSelect, button, checkFields, emptyState, field, icon, iconButton, multiSelect, skeleton } from "../ui/kit";
import { type Column, createDataTable } from "../ui/kit/data-table";
import { floatingPanel, isTopPanel } from "../ui/kit/floating-panel";
import "../styles/assets-cards.css";

export const PAGE_SIZE = 50;
/** q-assets-page: what the table shows until the user picks columns (11+ ran past the right edge at 1440 px) */
const DEFAULT_COLS = ["status", "asset_code", "name", "type", "ip_address", "location", "custodian", "updated"];
const DEBOUNCE_MS = 200;
export { STATUS_TH };
const FILTER_TH: Record<FilterKey, string> = {
  type: "ประเภท", floor: "ชั้น", room: "ห้อง", status: "สถานะ", is_asset: "สถานะทรัพย์สิน", lifecycle: "การใช้งาน",
  department: "หน่วยงาน", site: "ไซต์", warranty_before: "ประกันหมดก่อน", warranty_after: "ประกันหมดตั้งแต่",
};

const OCTET = "(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
const IPV4 = new RegExp(`^${OCTET}(\\.${OCTET}){3}$`);
/** IPv4, or something IPv6-shaped (the server does the strict check). */
export const ipError = (v: string): string | null =>
  !v || IPV4.test(v) || /^[0-9a-fA-F:]+$/.test(v) && v.includes(":") ? null : "IP Address ไม่ถูกต้อง";


export function createAssetsPage(o: {
  user: User;
  onClose: () => void;
  /** go to the floor view; asset = select it there (null when it isn't placed yet) */
  onShowOnFloor: (level: number, assetId: string | null) => void;
  /** embedded below other content (the dashboard): its own header, no close button */
  prelude?: { el: HTMLElement; labelledBy: string; path: string; onFilters?: (f: Filters) => void };
  /** one site's devices only (the site page): its filter is fixed, and new devices go to it */
  site?: string;
  /** send devices to another site (the site page, when the user may and the site is open) */
  transfer?: (assetIds: string[]) => void;
}) {
  const path = o.prelude?.path ?? "/assets";
  const canEdit = can(o.user, "asset.edit");
  const lock = o.site ?? "";
  let f: Filters = { ...fromSearch(location.search), ...(lock ? { site: lock } : {}) };
  let rows: AssetRow[] = [];
  let total = 0;
  let loaded = false;
  let token = 0;
  const types = new Map<string, AssetType>();
  let floors: Floor[] = [];
  let departments: Department[] = [];
  let sites: Site[] = [];

  const msg = h("p", { class: "err", role: "alert", hidden: true });
  const say = (t: string | null) => { msg.textContent = t ?? ""; msg.hidden = !t; };
  const live = h("p", { class: "sr-only", role: "status", "aria-live": "polite" });

  // ---- columns
  const txt = (v: string | null | undefined) => v ?? "";
  const floorOf = (r: AssetRow) => floors.find((x) => x.id === r.floor_id);
  const lifeOpts = Object.entries(LIFECYCLE) as [string, string][];
  const money = (v: string | null) => (v === null ? "" : Number(v).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  /** a coloured pill (text is the meaning; colour only helps scanning); `dot` adds a status light */
  const pill = (label: string, tone: string, dot = false) =>
    h("span", { class: "pill", "data-tone": tone }, dot ? h("i", { class: "pill-dot", "aria-hidden": "true" }) : null, label);
  const COLS: Column<AssetRow>[] = [
    { key: "status", label: "สถานะ", sort: "status", class: "c-status", cell: (r) =>
      r.status ? pill(STATUS_TH[r.status], r.status, true) : Object.assign(pill("ยังไม่ตั้ง monitor", "none"), { title: "ยังไม่มีการตรวจสถานะเครื่องนี้ — เปิดอุปกรณ์แล้วตั้งในแท็บ “การตรวจ”" }) },
    { key: "asset_code", label: "รหัส", sort: "asset_code", class: "mono", cell: (r) => txt(r.asset_code),
      edit: { kind: "text", value: (r) => txt(r.asset_code) } },
    { key: "name", label: "ชื่อ", sort: "name", class: "c-name", cell: (r) => r.name,
      edit: { kind: "text", value: (r) => r.name, validate: (v) => (v ? null : "ต้องมีชื่อ") } },
    { key: "type", label: "ประเภท", sort: "type_code", cell: (r) => {
      const t = types.get(r.type_code);
      return h("span", { class: "type-cell", style: `--c:${t?.color ?? "#94a3b8"}` }, icon(typeIcon(r.type_code), { size: 16 }), t?.name_th ?? r.type_code);
    }, edit: { kind: "select", value: (r) => r.type_code,
      get options() { return [...types.values()].filter((t) => t.is_active).map((t): [string, string] => [t.code, t.name_th]); } } },
    { key: "vendor", label: "ยี่ห้อ", sort: "vendor", cell: (r) => txt(r.vendor), edit: { kind: "text", value: (r) => txt(r.vendor) } },
    { key: "model", label: "รุ่น", sort: "model", cell: (r) => txt(r.model), edit: { kind: "text", value: (r) => txt(r.model) } },
    { key: "serial_no", label: "SN", sort: "serial_no", class: "mono", cell: (r) => txt(r.serial_no),
      edit: { kind: "text", value: (r) => txt(r.serial_no) } },
    { key: "service_tag", label: "Service Tag", class: "mono", cell: (r) => txt(r.service_tag),
      edit: { kind: "text", value: (r) => txt(r.service_tag) } },
    { key: "hostname", label: "ชื่อเครื่อง", class: "mono", cell: (r) => txt(r.hostname), edit: { kind: "text", value: (r) => txt(r.hostname) } },
    { key: "ip_address", label: "IP", sort: "ip_address", class: "mono", cell: (r) => txt(r.ip_address),
      edit: { kind: "text", value: (r) => txt(r.ip_address), validate: ipError } },
    { key: "mac_address", label: "MAC", class: "mono", cell: (r) => txt(r.mac_address), edit: { kind: "text", value: (r) => txt(r.mac_address) } },
    { key: "os_firmware", label: "OS / Firmware", cell: (r) => txt(r.os_firmware), edit: { kind: "text", value: (r) => txt(r.os_firmware) } },
    { key: "location", label: "ชั้น / ห้อง", sort: "floor", cell: (r) => {
      const fl = floorOf(r);
      if (fl) {
        const go = h("button", { type: "button", class: "k-link", "data-act": "show", "aria-label": `ดู ${r.name} บนผัง`, title: "ดูบนผัง" }, icon("map", { size: 14 }));
        go.addEventListener("click", () => o.onShowOnFloor(fl.level, r.id));
        return h("span", { class: "loc" }, [r.floor_name ?? fl.name, r.room_name].filter(Boolean).join(" · "), go);
      }
      if (r.start_floor !== null) {
        const go = h("button", { type: "button", class: "k-link", "data-act": "show", "aria-label": `ไปชั้น ${r.start_floor} เพื่อจัดวาง`, title: "ไปจัดวาง" }, icon("map", { size: 14 }));
        go.addEventListener("click", () => o.onShowOnFloor(r.start_floor ?? 0, null));
        return h("span", { class: "loc waiting" }, `รอจัดวาง · ชั้น ${r.start_floor}`, go);
      }
      return h("span", { class: "note" }, "ยังไม่ระบุ");
    } },
    { key: "is_asset", label: "สถานะทรัพย์สิน", sort: "is_asset", cell: (r) => pill(IS_ASSET(r.is_asset), r.is_asset ? "asset" : "not-asset"),
      edit: { kind: "select", value: (r) => String(r.is_asset), options: [["true", IS_ASSET(true)], ["false", IS_ASSET(false)]] } },
    { key: "lifecycle", label: "การใช้งาน", sort: "lifecycle", cell: (r) => pill(LIFECYCLE[r.lifecycle] ?? r.lifecycle, LIFECYCLE_TONE[r.lifecycle] ?? "muted"),
      edit: { kind: "select", value: (r) => r.lifecycle, options: lifeOpts } },
    { key: "department", label: "หน่วยงาน", cell: (r) => txt(r.department_name) },
    { key: "custodian", label: "ผู้ดูแล", sort: "custodian", cell: (r) => txt(r.custodian), edit: { kind: "text", value: (r) => txt(r.custodian) } },
    { key: "purchase_date", label: "วันที่ซื้อ", sort: "purchase_date", class: "num", cell: (r) => dateOnly(r.purchase_date),
      edit: { kind: "date", value: (r) => txt(r.purchase_date) } },
    { key: "purchase_price", label: "ราคา (บาท)", sort: "purchase_price", class: "num", cell: (r) => money(r.purchase_price),
      edit: { kind: "text", value: (r) => txt(r.purchase_price), validate: (v) => (v === "" || /^\d+(\.\d{1,2})?$/.test(v) ? null : "ราคาเป็นตัวเลข") } },
    { key: "invoice_no", label: "อ้างอิงใบกำกับภาษี", sort: "invoice_no", class: "mono", cell: (r) => txt(r.invoice_no),
      edit: { kind: "text", value: (r) => txt(r.invoice_no) } },
    { key: "invoice_date", label: "วันที่ใบกำกับภาษี", sort: "invoice_date", class: "num", cell: (r) => dateOnly(r.invoice_date),
      edit: { kind: "date", value: (r) => txt(r.invoice_date) } },
    { key: "warranty_end", label: "ประกันถึง", sort: "warranty_end", class: "num", cell: (r) => {
      if (!r.warranty_end) return "";
      const past = r.warranty_end < new Date().toISOString().slice(0, 10);
      return h("span", { class: past ? "expired" : "" }, dateOnly(r.warranty_end));
    }, edit: { kind: "date", value: (r) => txt(r.warranty_end) } },
    { key: "notes", label: "หมายเหตุ", class: "c-notes", cell: (r) => (r.notes ? h("span", { title: r.notes }, r.notes) : ""),
      edit: { kind: "text", value: (r) => txt(r.notes) } },
    { key: "comments", label: "คอมเมนต์", class: "num", cell: (r) => (r.comment_count ? String(r.comment_count) : "") },
    { key: "created", label: "เพิ่มเมื่อ", sort: "created_at", class: "c-when", cell: (r) => byWhen(r.created_by_name, r.created_at) },
    { key: "updated", label: "แก้ล่าสุด", sort: "updated_at", class: "c-when", cell: (r) => byWhen(r.updated_by_name, r.updated_at) },
  ];
  /** column key → PATCH field and value */
  function patchOf(key: string, v: string): Record<string, unknown> {
    if (key === "type") return { type_code: v };
    if (key === "is_asset") return { is_asset: v === "true" };
    return { [key]: v === "" ? null : v };
  }

  const table = createDataTable<AssetRow>({
    columns: COLS, storageKey: `itops.table.assets.v2.${o.user.id}`, label: "อุปกรณ์ทั้งหมด", canEdit,
    defaultHidden: COLS.map((c) => c.key).filter((k) => !DEFAULT_COLS.includes(k)),
    onSort: (s) => { f = { ...f, sort: s, page: 1 }; void load(); },
    onOpen: (r) => void openDrawer(r.id),
    onEdit: (r, key, v) => save(r, patchOf(key, v)),
    onSelect: () => paintBulk(),
  });

  // ---- saving in place, with the 409 choice
  function merge(a: Asset): void {
    rows = rows.map((r) => (r.id === a.id ? { ...r, ...a } : r));
    table.setRows(rows, f.sort);
  }
  async function save(r: AssetRow, body: Record<string, unknown>, version = r.version): Promise<void> {
    table.markRow(r.id, null);
    try {
      merge(await floorsApi.updateAsset(r.id, { version, ...body }));
      live.textContent = `บันทึก ${r.name} แล้ว`;
    } catch (e) {
      const current = e instanceof ApiError && e.code === "VERSION_CONFLICT" ? (e.details["current"] as Asset | undefined) : undefined;
      if (current) {
        const theirs = Object.keys(body).map((k) => `${k}: ${String((current as unknown as Record<string, unknown>)[k] ?? "—")}`).join(", ");
        const useTheirs = button({ label: "ใช้ค่าล่าสุด", size: "sm", variant: "secondary", onClick: () => { table.markRow(r.id, null); merge(current); } });
        useTheirs.dataset["act"] = "theirs";
        const keepMine = button({ label: "บันทึกค่าของฉันทับ", size: "sm", variant: "danger", onClick: () => void save({ ...r, ...current }, body, current.version) });
        keepMine.dataset["act"] = "mine";
        table.markRow(r.id, "conflict", [h("span", {}, icon("alert"), ` มีคนแก้ก่อนคุณ — ค่าล่าสุด ${theirs}`), useTheirs, keepMine]);
      } else {
        table.markRow(r.id, "error", [h("span", {}, errText(e))]);
      }
    }
  }

  // ---- search + filter chips (kept in the URL)
  const search = h("input", { type: "search", id: "assets-q", placeholder: "ค้นหา ชื่อ / รหัส / SN / IP / hostname", "aria-label": "ค้นหาอุปกรณ์",
    maxlength: "100", class: "k-control", autocomplete: "off" });
  search.value = f.q;
  let debounce = 0;
  search.addEventListener("input", () => {
    clearTimeout(debounce);
    debounce = window.setTimeout(() => { f = { ...f, q: search.value, page: 1 }; void load(); }, DEBOUNCE_MS);
  });
  const chips = h("div", { class: "chips", role: "list", "aria-label": "ตัวกรองที่ใช้อยู่" });
  const chipLabel = (k: FilterKey, v: string): string => {
    switch (k) {
      case "type": return v.split(",").map((c) => types.get(c)?.name_th ?? c).join(", ");
      case "floor": return v.split(",").map((id) => floors.find((x) => x.id === id)?.name ?? id).join(", ");
      case "room": return rows.find((r) => r.room_id === v)?.room_name ?? "ที่เลือก";
      case "status": return v.split(",").map((s) => STATUS_TH[s as MonitorStatus] ?? s).join(", ");
      case "is_asset": return IS_ASSET(v === "true");
      case "lifecycle": return LIFECYCLE[v] ?? v;
      case "department": return departments.find((d) => d.id === v)?.name ?? v;
      case "site": return sites.find((s) => s.id === v)?.name ?? v;
      case "warranty_before":
      case "warranty_after": return dateOnly(v);
    }
  };
  const setFilter = (k: FilterKey, v: string) => { f = { ...f, [k]: v, page: 1 }; void load(); };
  function renderChips(): void {
    const act = activeFilters(f).filter((x) => !(lock && x.key === "site"));
    const clear = button({ label: "ล้างตัวกรอง", size: "sm", variant: "ghost", id: "assets-clear",
      onClick: () => { f = { ...EMPTY, sort: f.sort, site: lock }; search.value = ""; void load(); } });
    chips.replaceChildren(...act.map(({ key, value }) => {
      const x = h("button", { type: "button", class: "chip-x", "aria-label": `เอาตัวกรอง ${FILTER_TH[key]} ออก` }, icon("x", { size: 14 }));
      x.addEventListener("click", () => setFilter(key, ""));
      return h("span", { class: "fchip", role: "listitem", "data-filter": key }, h("b", {}, FILTER_TH[key] + ":"), " " + chipLabel(key, value), x);
    }), ...(act.length || f.q ? [clear] : []));
    for (const [k, c] of Object.entries(pickers)) c.value = f[k as FilterKey];
    for (const [k, m] of multi) m.set(f[k] ? f[k].split(",") : []);
  }
  const opt = (v: string, l: string) => h("option", { value: v }, l);
  const pickers: Partial<Record<FilterKey, HTMLSelectElement | HTMLInputElement>> = {
    is_asset: h("select", { name: "is_asset" }, opt("", "ทั้งหมด"), opt("true", IS_ASSET(true)), opt("false", IS_ASSET(false))),
    lifecycle: h("select", { name: "lifecycle" }, opt("", "ทั้งหมด"), ...lifeOpts.map(([v, l]) => opt(v, l))),
    department: h("select", { name: "department" }),
    site: h("select", { name: "site" }),
    warranty_before: h("input", { type: "date", name: "warranty_before" }),
  };
  // several types at once (q-asset-type-filter): ?type=pc,switch
  const pick = (k: FilterKey) => multiSelect({ name: k, label: FILTER_TH[k], onChange: (v) => setFilter(k, v.join(",")) });
  const typePick = pick("type");
  const floorPick = pick("floor"); // q-asset-multi-filter: several floors and statuses too
  const statusPick = pick("status");
  statusPick.setOptions(Object.entries(STATUS_TH).map(([value, label]) => ({ value, label })));
  const multi: [FilterKey, MultiSelect][] = [["type", typePick], ["floor", floorPick], ["status", statusPick]];
  for (const [k, c] of Object.entries(pickers)) c.addEventListener("change", () => setFilter(k as FilterKey, c.value));
  function fillPickers(): void {
    const order = Object.keys(TYPE_CATEGORY);
    const cat = (t: AssetType) => (t.category && order.includes(t.category) ? t.category : "other");
    typePick.setOptions([...types.values()].sort((a, b) => order.indexOf(cat(a)) - order.indexOf(cat(b)))
      .map((t) => ({ value: t.code, label: t.name_th, group: TYPE_CATEGORY[cat(t)] ?? "อื่น ๆ" })));
    floorPick.setOptions(floors.map((x) => ({ value: x.id, label: x.name })));
    pickers.department?.replaceChildren(opt("", "ทั้งหมด"), ...departments.map((d) => opt(d.id, d.name)));
    pickers.site?.replaceChildren(opt("", "ทั้งหมด"), ...sites.map((s) => opt(s.id, s.name)));
    // one site (or the site page) has nothing to pick: the filter only shows once there is a second site
    pickers.site?.closest(".k-field")?.toggleAttribute("hidden", !!lock || sites.length < 2);
  }
  const filterMenu = h("details", { class: "k-cols filters" },
    h("summary", { class: "k-btn", "data-variant": "secondary", "data-size": "sm" }, icon("sliders"), h("span", { class: "k-btn-label" }, "ตัวกรอง")),
    h("div", { class: "k-cols-pop grid2" }, ...multi.map(([k, m]) => h("div", { class: "k-field k-multi-field" }, h("span", { class: "k-field-label" }, FILTER_TH[k]), m.el)),
      ...Object.entries(pickers).map(([k, c]) => field({ label: FILTER_TH[k as FilterKey], control: c }).el)));

  // ---- bulk bar
  const bulkIs = h("select", { "aria-label": "สถานะทรัพย์สิน (ที่เลือก)", class: "k-control" }, opt("", "สถานะทรัพย์สิน: ไม่เปลี่ยน"), opt("true", IS_ASSET(true)), opt("false", IS_ASSET(false)));
  const bulkLife = h("select", { "aria-label": "การใช้งาน (ที่เลือก)", class: "k-control" }, opt("", "การใช้งาน: ไม่เปลี่ยน"), ...lifeOpts.map(([v, l]) => opt(v, l)));
  const bulkDep = h("select", { "aria-label": "หน่วยงาน (ที่เลือก)", class: "k-control" });
  const bulkCount = h("b");
  const apply = button({ label: "ใช้กับที่เลือก", size: "sm", variant: "primary", id: "bulk-apply", onClick: () => void applyBulk() });
  const exportBtn: ReturnType<typeof button> = button({ label: "ส่งออก Excel", icon: "download", size: "sm", variant: "secondary", id: "bulk-export",
    onClick: () => exportXlsx(true, exportBtn) });
  const exportAll: ReturnType<typeof button> = button({ label: "ส่งออก", icon: "download", size: "sm", variant: "ghost", id: "assets-export",
    title: "Excel ตามตัวกรองและคอลัมน์ที่แสดงอยู่", onClick: () => exportXlsx(false, exportAll) });
  const unselect = button({ label: "ยกเลิกเลือก", size: "sm", variant: "ghost", onClick: () => table.clearSelection() });
  // Task 17: one A4 sheet (21 stickers each) for the selected rows
  const labelsBtn: ReturnType<typeof button> = button({ label: "พิมพ์ป้าย QR", icon: "qr-code", size: "sm", variant: "secondary",
    id: "bulk-labels", title: "PDF ป้ายสติกเกอร์ A4 (21 ดวง/แผ่น) — สแกนแล้วเปิดอุปกรณ์บนมือถือ", onClick: () => {
      labelsBtn.setLoading(true);
      say(null);
      downloadLabels([...table.selected()])
        .then((name) => { live.textContent = `ดาวน์โหลด ${name} แล้ว`; })
        .catch((e: unknown) => say(errText(e)))
        .finally(() => labelsBtn.setLoading(false));
    } });
  const transferBtn = o.transfer
    ? button({ label: "โอนย้ายไซต์", icon: "arrow-right", size: "sm", variant: "secondary", id: "bulk-transfer",
      onClick: () => o.transfer?.([...table.selected()]) })
    : null;
  const bulkBar = h("div", { class: "bulk-bar", role: "region", "aria-label": "จัดการที่เลือก", hidden: true },
    bulkCount, ...(canEdit ? [bulkIs, bulkLife, bulkDep, apply] : []), exportBtn, ...(canEdit ? [labelsBtn] : []), transferBtn, unselect);
  function paintBulk(): void {
    const n = table.selected().size;
    bulkBar.hidden = n === 0;
    bulkCount.textContent = `เลือก ${n} รายการ`;
  }
  async function applyBulk(): Promise<void> {
    const set: BulkSet = {};
    if (bulkIs.value) set.is_asset = bulkIs.value === "true";
    if (bulkLife.value) set.lifecycle = bulkLife.value;
    if (bulkDep.value) set.department_id = bulkDep.value === "none" ? null : bulkDep.value;
    if (!Object.keys(set).length) { say("เลือกค่าที่จะเปลี่ยนก่อน"); return; }
    const ids = table.selected();
    const items = rows.filter((r) => ids.has(r.id)).map((r) => ({ id: r.id, version: r.version }));
    apply.setLoading(true);
    say(null);
    try {
      await assetsApi.bulk(items, set);
      live.textContent = `แก้ ${items.length} รายการแล้ว`;
      bulkIs.value = bulkLife.value = bulkDep.value = "";
      table.clearSelection();
      await load();
    } catch (e) {
      say(errText(e));
    } finally {
      apply.setLoading(false);
    }
  }
  /** the register as Excel through the server (audited): the selected rows, or everything the filters match */
  function exportXlsx(selectedOnly: boolean, b: ReturnType<typeof button>): void {
    const params: ReportParams = { cols: table.visibleKeys() };
    if (selectedOnly) params["ids"] = [...table.selected()];
    else Object.assign(params, { q: f.q, type: f.type, floor: f.floor, room: f.room, status: f.status, is_asset: f.is_asset,
      lifecycle: f.lifecycle, department: f.department, site: f.site, warranty_before: f.warranty_before, warranty_after: f.warranty_after, sort: f.sort });
    b.setLoading(true);
    say(null);
    downloadReport("assets", "xlsx", params)
      .then((name) => { live.textContent = `ดาวน์โหลด ${name} แล้ว`; })
      .catch((e: unknown) => say(errText(e)))
      .finally(() => b.setLoading(false));
  }


  // ---- body: table, pager, empty state
  const tableHost = h("div", { class: "assets-table" }, skeleton(6));
  const pager = h("nav", { class: "pager", "aria-label": "หน้า" });
  const countEl = h("span", { class: "count" });
  function renderPager(): void {
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const prev = button({ label: "ก่อนหน้า", icon: "chevron-left", size: "sm", variant: "ghost", disabled: f.page <= 1,
      onClick: () => { f = { ...f, page: f.page - 1 }; void load(); } });
    const next = button({ label: "ถัดไป", icon: "chevron-right", size: "sm", variant: "ghost", disabled: f.page >= pages,
      onClick: () => { f = { ...f, page: f.page + 1 }; void load(); } });
    pager.hidden = total <= PAGE_SIZE;
    pager.replaceChildren(prev, h("span", {}, `หน้า ${f.page} / ${pages}`), next);
    countEl.textContent = `${total.toLocaleString("th-TH")} รายการ`;
  }
  function renderBody(): void {
    if (!rows.length) {
      const filtered = !!(f.q || activeFilters(f).length);
      tableHost.replaceChildren(filtered
        ? emptyState({ icon: "search", title: "ไม่พบอุปกรณ์ที่ตรงกับตัวกรอง", body: "ลองค้นด้วยคำอื่น หรือล้างตัวกรอง",
          action: { label: "ล้างตัวกรอง", icon: "x", onClick: () => { f = { ...EMPTY, sort: f.sort }; search.value = ""; void load(); } } })
        : emptyState({ icon: "package", title: "ยังไม่มีอุปกรณ์", body: canEdit ? "เพิ่มทีละรายการ หรือนำเข้าจากไฟล์ Excel" : "ยังไม่มีใครเพิ่มอุปกรณ์",
          ...(canEdit ? { action: { label: "เพิ่มทรัพย์สิน", onClick: () => openAdd() } } : {}) }));
      return;
    }
    if (tableHost.firstChild !== table.el) tableHost.replaceChildren(table.el);
  }

  async function load(): Promise<void> {
    const my = ++token;
    if (location.pathname === path) {
      try { history.replaceState(history.state, "", path + toSearch(lock ? { ...f, site: "" } : f)); } catch { /* sandboxed */ }
    }
    renderChips();
    o.prelude?.onFilters?.(f);
    table.setBusy(true);
    try {
      const p = await assetsApi.list(apiQuery(f, PAGE_SIZE));
      if (my !== token) return;
      rows = p.items;
      total = p.total;
      loaded = true;
      say(null);
      table.setRows(rows, f.sort);
      renderBody();
      renderPager();
      renderChips(); // room names come with the rows
      paintBulk();
    } catch (e) {
      if (my === token) say(errText(e));
    } finally {
      if (my === token) table.setBusy(false);
    }
  }

  async function refresh(): Promise<void> {
    if (!loaded) {
      try {
        const [t, b, d, s] = await Promise.all([floorsApi.types(), floorsApi.buildings(), assetsApi.departments(),
          sitesApi.list().catch(() => [])]);
        for (const x of t) types.set(x.code, x);
        // a site's own floors only; buildings with no site are head office's
        floors = b.filter((x) => !lock || (x.site_id ?? HQ_ID) === lock).flatMap((x) => x.floors).sort((a, c) => a.level - c.level);
        departments = d;
        sites = s;
        fillPickers();
        bulkDep.replaceChildren(opt("", "หน่วยงาน: ไม่เปลี่ยน"), opt("none", "ไม่ระบุหน่วยงาน"), ...d.map((x) => opt(x.id, x.name)));
        fillAddForm();
      } catch (e) {
        say(errText(e));
      }
    }
    await load();
  }

  // ---- floating panels: device details and the add form
  const scroll = h("div", { class: "page-scroll" });
  const tray = h("div", { class: "fp-tray", role: "group", "aria-label": "หน้าต่างที่ย่อไว้" });
  const drawer = createDrawer({
    canEdit,
    canConfig: can(o.user, "monitoring.config"),
    canRevert: can(o.user, "revision.revert"),
    onMonitorChanged: () => void load(),
    me: { id: o.user.id, canComment: can(o.user, "comment.write"), canModerate: can(o.user, "comment.moderate") },
    types,
    onClose: () => undefined,
    onSaved: () => void load(),
    onSelect: (id) => void openDrawer(id),
    onDeleted: () => { drawer.hide(); void load(); },
    ...(o.transfer ? { onTransfer: (id: string) => o.transfer?.([id]) } : {}),
  });
  const addPanel = h("section", { class: "add-panel", hidden: true, tabindex: "-1" });
  const el = h("section", { class: "page assets-page", "aria-labelledby": o.prelude?.labelledBy ?? "assets-title" },
    scroll, drawer.el, addPanel, tray);
  const drawerPanel = floatingPanel({ id: "table-drawer", el: drawer.el, label: "รายละเอียดอุปกรณ์", icon: "info", handle: ".dh",
    container: el, tray, isOpen: () => drawer.el.classList.contains("on"), min: { w: 320, h: 240 }, max: { w: 720, h: 2000 } });
  drawer.setChrome({ header: [drawerPanel.minButton], frame: [drawerPanel.grip] });
  const addFp = floatingPanel({ id: "asset-add", el: addPanel, label: "เพิ่มทรัพย์สิน", icon: "plus", handle: ".dh",
    container: el, tray, isOpen: () => !addPanel.hidden, min: { w: 320, h: 300 }, max: { w: 720, h: 2000 } });
  async function openDrawer(id: string): Promise<void> {
    drawerPanel.restore();
    const r = rows.find((x) => x.id === id);
    await drawer.show(id, r ? [r.floor_name, r.room_name].filter(Boolean).join(" · ") : "");
  }

  // the add form
  const fType = h("select", { name: "type_code" });
  const fName = h("input", { name: "name", maxlength: "200" });
  const fCode = h("input", { name: "asset_code", maxlength: "64" });
  const fVendor = h("input", { name: "vendor", maxlength: "100" });
  const fModel = h("input", { name: "model", maxlength: "200" });
  const fSerial = h("input", { name: "serial_no", maxlength: "100" });
  const fIp = h("input", { name: "ip_address", maxlength: "45", inputmode: "decimal" });
  const fIs = h("select", { name: "is_asset" }, opt("true", IS_ASSET(true)), opt("false", IS_ASSET(false)));
  const fFloor = h("select", { name: "start_floor_id" });
  const ipField = field({ label: "IP Address", control: fIp });
  const typeField = field({ label: "ประเภท", control: fType, required: true });
  const nameField = field({ label: "ชื่อ", control: fName, required: true });
  let dupAsked = ""; // UX.42: the name we already warned about; a second save of the same name goes through
  const addErr = h("p", { class: "err", role: "alert" });
  function fillAddForm(): void {
    fType.replaceChildren(opt("", "— เลือกประเภท —"), ...[...types.values()].filter((t) => t.is_active).map((t) => opt(t.code, t.name_th)));
    fFloor.replaceChildren(opt("", "— ยังไม่ระบุ —"), ...floors.map((x) => opt(x.id, x.name)));
  }
  const addSubmit = button({ label: "บันทึก", icon: "check", variant: "primary", type: "submit" });
  const addForm = h("form", { class: "form add-form", id: "asset-add-form", novalidate: true },
    h("div", { class: "grid2" },
      typeField.el, nameField.el,
      field({ label: "รหัสทรัพย์สิน", control: fCode, hint: "ไม่มีก็เว้นได้" }).el, field({ label: "ยี่ห้อ", control: fVendor }).el,
      field({ label: "รุ่น", control: fModel }).el, field({ label: "Serial No.", control: fSerial }).el,
      ipField.el, field({ label: "สถานะทรัพย์สิน", control: fIs }).el),
    field({ label: "ชั้น", control: fFloor, hint: "เลือกชั้นแล้วจะอยู่ในรายการ \"รอจัดวาง\" ของชั้นนั้น — ไปวางบนผังทีหลัง" }).el,
    addErr,
    h("div", { class: "acts" }, button({ label: "ยกเลิก", variant: "ghost", onClick: () => closeAdd() }), addSubmit));
  addForm.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!checkFields([typeField, nameField])) return;
    const bad = ipError(fIp.value.trim());
    ipField.setError(bad);
    if (bad) { fIp.focus(); return; }
    const name = fName.value.trim();
    const create = (): void => {
    const body: Record<string, unknown> = { type_code: fType.value, name, is_asset: fIs.value === "true" };
    for (const c of [fCode, fVendor, fModel, fSerial, fIp]) if (c.value.trim()) body[c.name] = c.value.trim();
    if (fFloor.value) body["start_floor_id"] = fFloor.value;
    if (lock) body["site_id"] = lock;
    addSubmit.setLoading(true);
    addErr.textContent = "";
    floorsApi.createAsset(body).then(async (a) => {
      closeAdd();
      addForm.reset();
      await load();
      if (!rows.some((r) => r.id === a.id)) { // not on this page / filter: show it on top for now
        const fl = floors.find((x) => x.id === fFloor.value);
        rows = [{ ...a, department_id: null, department_name: null, floor_id: null, floor_name: null, room_id: null, room_name: null,
          start_floor: fl ? fl.level : null, status: null, comment_count: 0 }, ...rows];
        table.setRows(rows, f.sort);
        renderBody();
      }
      table.flash(a.id);
      live.textContent = `เพิ่ม ${a.name} แล้ว`;
    }).catch((err: unknown) => { addErr.textContent = errText(err); })
      .finally(() => addSubmit.setLoading(false));
    };
    if (dupAsked === name) { create(); return; }
    addSubmit.setLoading(true);
    searchApi.find(name, 50).then((hits) => hits.filter((x) => x.matched === "name" && x.name.trim().toLowerCase() === name.toLowerCase()).length, () => 0).then((n) => {
      if (!n) { create(); return; }
      dupAsked = name; addSubmit.setLoading(false);
      nameField.setError(`มีอุปกรณ์ชื่อนี้แล้ว ${n} รายการ — กดบันทึกอีกครั้งถ้าต้องการเพิ่มซ้ำ`);
    });
  });
  fName.addEventListener("input", () => { dupAsked = ""; nameField.setError(null); });
  const addClose = h("button", { type: "button", class: "x", "aria-label": "ปิด", title: "ปิด" }, icon("x", { size: 18 }));
  addClose.addEventListener("click", () => closeAdd());
  addPanel.append(h("div", { class: "dh" }, h("h2", {}, "เพิ่มทรัพย์สิน"), h("span", { class: "tools" }, addFp.minButton, addClose)), addForm);
  function openAdd(): void {
    addFp.restore();
    addPanel.hidden = false;
    fType.focus();
  }
  function closeAdd(): void { addPanel.hidden = true; addBtn?.focus(); }

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !el.isConnected || e.defaultPrevented) return;
    if (!addPanel.hidden && isTopPanel(addPanel)) { e.preventDefault(); closeAdd(); return; }
    if (drawer.el.classList.contains("on") && isTopPanel(drawer.el)) { e.preventDefault(); drawer.hide(); }
  };
  document.addEventListener("keydown", onKey);

  const addBtn = canEdit ? button({ label: "เพิ่มทรัพย์สิน", icon: "plus", variant: "primary", size: "sm", id: "asset-add", onClick: () => openAdd() }) : null;
  // nav-rail B: import lives here, not in the rail; the shell routes by address, the way Back does
  const importBtn = !o.prelude && can(o.user, "data.import") ? button({ label: "นำเข้า", icon: "upload", size: "sm", id: "import-btn", title: "นำเข้าจากไฟล์ Excel",
    onClick: () => { history.pushState({ itops: 1 }, "", "/import"); window.dispatchEvent(new PopStateEvent("popstate")); } }) : null;
  const close = o.prelude ? null : iconButton({ icon: "x", label: "ปิดหน้าทะเบียนทรัพย์สิน", onClick: () => o.onClose() });
  scroll.append(
    ...(o.prelude ? [o.prelude.el] : []),
    h("header", { class: o.prelude ? "section-head" : "page-head", id: "assets-table" },
      o.prelude ? null : h("span", { class: "page-icon" }, icon("table", { size: 20 })),
      h(o.prelude ? "h3" : "h2", { id: "assets-title", tabindex: "-1" }, o.prelude ? "อุปกรณ์ทั้งหมด" : "ทะเบียนทรัพย์สิน"), countEl, h("span", { class: "sp" }), importBtn, addBtn, close),
    h("div", { class: "assets-tools" }, h("span", { class: "search" }, icon("search", { size: 16 }), search), filterMenu, table.columnsMenu, exportAll),
    chips, msg, live, bulkBar, tableHost, pager);
  renderChips();

  return {
    el,
    refresh,
    /** reload the table only (the dashboard's 30 s refresh) */
    reload: () => load(),
    filters: () => f,
    /** replace the filters (search stays unless given) and reload — the dashboard's KPI cards */
    setFilters(next: Partial<Filters>): void {
      f = { ...EMPTY, sort: f.sort, ...next, ...(lock ? { site: lock } : {}), page: 1 };
      search.value = f.q;
      void load();
    },
    open: (id: string) => void openDrawer(id),
    dispose() {
      document.removeEventListener("keydown", onKey);
      drawerPanel.dispose();
      addFp.dispose();
    },
  };
}
