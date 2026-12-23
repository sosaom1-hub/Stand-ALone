/**
 * "รายงาน": a menu of modules on the left, one shown at a time (Q19), named in the address (/reports#ma).
 * - ส่งออกรายงาน: seven ready-made reports in three groups, and — for Admin — the whole database
 *   as one Excel file. Each card: pick Excel, CSV or PDF (Thai, A4, the same header block), press one button.
 * - ตรวจนับ (§21) · MA (§25) · งานแจ้งซ่อม (§26): each panel is built, and loads its data, the first time its
 *   tab opens. Software License has its own page, /software (§35), in the side rail.
 * The table's own "ส่งออก" exports what the table is filtered to.
 */
import { ApiError } from "../api/client";
import { type ReportFormat, type ReportKind, type ReportParams, downloadReport } from "../api/reports";
import { h } from "../lib/dom";
import { button, icon, iconButton } from "../ui/kit";
import type { IconName } from "../ui/kit/icon";

const ymd = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" });
const DAY = 86_400_000;

type Params = { el: HTMLElement; read: () => ReportParams };
interface Def { kind: ReportKind; title: string; body: string; icon: IconName; tone: string; params?: () => Params; formats?: ReportFormat[] }

/** a date range with quick presets (7 / 30 / 90 days, ending today); typing a date clears the preset */
function dateRange(): Params {
  const now = new Date();
  const from = h("input", { type: "date", name: "date_from", class: "k-control", value: ymd(new Date(now.getTime() - 6 * DAY)), "aria-label": "ตั้งแต่วันที่" });
  const to = h("input", { type: "date", name: "date_to", class: "k-control", value: ymd(now), "aria-label": "ถึงวันที่" });
  const presets = [7, 30, 90].map((d) => {
    const b = h("button", { type: "button", class: "rp-chip", "data-preset": String(d), "aria-pressed": String(d === 7) }, `${d} วัน`);
    b.addEventListener("click", () => {
      const today = new Date();
      to.value = ymd(today);
      from.value = ymd(new Date(today.getTime() - (d - 1) * DAY));
      for (const x of presets) x.setAttribute("aria-pressed", String(x === b));
    });
    return b;
  });
  const manual = () => { for (const x of presets) x.setAttribute("aria-pressed", "false"); };
  from.addEventListener("input", manual);
  to.addEventListener("input", manual);
  return {
    el: h("div", { class: "rp-params" },
      h("div", { class: "rp-chips", role: "group", "aria-label": "ช่วงเวลาด่วน" }, ...presets),
      h("div", { class: "rp-range" }, from, h("span", { "aria-hidden": "true" }, "–"), to)),
    read: () => ({ date_from: from.value, date_to: to.value }),
  };
}

/** a year so far (1 Jan – today), editable: costs are read by year */
function yearRange(): Params {
  const now = new Date();
  const from = h("input", { type: "date", name: "date_from", class: "k-control", value: `${now.getFullYear()}-01-01`, "aria-label": "ตั้งแต่วันที่" });
  const to = h("input", { type: "date", name: "date_to", class: "k-control", value: ymd(now), "aria-label": "ถึงวันที่" });
  return { el: h("div", { class: "rp-params" }, h("div", { class: "rp-range" }, from, h("span", { "aria-hidden": "true" }, "–"), to)),
    read: () => ({ date_from: from.value, date_to: to.value }) };
}

const GROUPS: { key: string; title: string; body: string; defs: Def[] }[] = [
  { key: "register", title: "ทะเบียนและสรุป", body: "ภาพรวมของอุปกรณ์ที่มีอยู่ตอนนี้", defs: [
    { kind: "assets", title: "ทะเบียนทรัพย์สิน", icon: "table", tone: "accent",
      body: "อุปกรณ์ทุกชิ้นทุกคอลัมน์ · ต้องการเฉพาะบางส่วน ใช้ \"ส่งออก\" ในตารางหน้าภาพรวม (ตามตัวกรองที่ตั้งไว้)" },
    { kind: "by_location", title: "สรุปตามชั้นและห้อง", icon: "building", tone: "teal", body: "จำนวนอุปกรณ์ต่อชั้น / ห้อง / ประเภท" },
    { kind: "by_status", title: "สรุปตามประเภทและสถานะ", icon: "dashboard", tone: "ok", body: "ตัวเลขเดียวกับกราฟในหน้าภาพรวม" },
  ] },
  { key: "watch", title: "ติดตาม", body: "รายการที่ควรดูแลต่อ", defs: [
    { kind: "warranty", title: "ประกันใกล้หมด", icon: "calendar", tone: "warn", body: "อุปกรณ์ที่ประกันหมดภายในช่วงที่เลือก นับจากวันนี้",
      params: () => {
        const days = h("select", { name: "days", class: "k-control", "aria-label": "ภายในกี่วัน" },
          ...[30, 60, 90].map((d) => h("option", { value: String(d), selected: d === 90 }, `ภายใน ${d} วัน`)));
        return { el: h("div", { class: "rp-params" }, days), read: () => ({ days: days.value }) };
      } },
    { kind: "not_asset", title: "อุปกรณ์ที่ไม่เป็นทรัพย์สิน", icon: "tag", tone: "orange", body: "เรียงตามประเภท พร้อมชั้น/ห้องและหมายเหตุ" },
  ] },
  { key: "history", title: "ประวัติและแจ้งเตือน", body: "เลือกช่วงวันที่ที่ต้องการ", defs: [
    { kind: "changes", title: "ประวัติการเปลี่ยนแปลง", icon: "history", tone: "violet", body: "ใคร ทำอะไร เมื่อไร ค่าก่อน-หลัง", params: dateRange },
    { kind: "alerts", title: "แจ้งเตือน", icon: "bell", tone: "down", body: "แจ้งเตือนที่เปิดในช่วงวันที่ พร้อมผู้รับทราบและผู้ปิด", params: dateRange },
  ] },
  // the Software module for the whole company
  { key: "software", title: "Software ทั้งบริษัท", body: "โปรแกรม License การติดตั้ง ค่าใช้จ่าย และการใช้สิทธิ์", defs: [
    { kind: "software_all", title: "รายงานซอฟต์แวร์ทั้งบริษัท (ชุดเต็ม)", icon: "archive", tone: "accent", formats: ["xlsx"],
      body: "6 รายงานด้านล่าง แยกแผ่นงาน + แผ่นสรุป ในไฟล์ Excel เดียว · สำหรับส่งหัวหน้า / ผู้ตรวจสอบ" },
    { kind: "software_register", title: "ทะเบียนซอฟต์แวร์", icon: "lock", tone: "accent", body: "ทุกโปรแกรม: License seat เครื่องที่ลง วันหมด ค่าใช้จ่ายปีนี้" },
    { kind: "software_by_asset", title: "ซอฟต์แวร์รายเครื่อง", icon: "computer", tone: "teal", body: "แต่ละเครื่องมีโปรแกรมอะไร ได้มาจาก License หรือการติดตั้ง" },
    { kind: "software_by_department", title: "ซอฟต์แวร์ตามแผนก", icon: "users", tone: "ok", body: "จำนวนเครื่อง seat และค่าใช้จ่ายประมาณการต่อแผนก" },
    { kind: "software_expiry", title: "License ใกล้หมด / หมดแล้ว", icon: "calendar", tone: "warn", body: "เรียงตามวันหมด รวมที่หมดแล้ว",
      params: () => {
        const days = h("select", { name: "days", class: "k-control", "aria-label": "ภายในกี่วัน" },
          ...[30, 60, 90].map((d) => h("option", { value: String(d), selected: d === 90 }, `ภายใน ${d} วัน`)));
        return { el: h("div", { class: "rp-params" }, days), read: () => ({ days: days.value }) };
      } },
    { kind: "software_cost", title: "ค่าใช้จ่ายซอฟต์แวร์", icon: "tag", tone: "orange", body: "ทุกรอบที่ซื้อ/ต่ออายุในช่วง พร้อมรวมต่อปีและต่อหมวด", params: yearRange },
    { kind: "software_compliance", title: "ตรวจสอบการใช้สิทธิ์", icon: "shield", tone: "down", body: "seat เกิน · หมดแต่ยังผูกเครื่อง · โปรแกรมเลิกใช้ที่ยังติดตั้ง" },
    { kind: "software_changes", title: "ประวัติการเปลี่ยนแปลง Software", icon: "history", tone: "violet", body: "ใคร ทำอะไร กับโปรแกรมไหน เมื่อไร", params: dateRange },
  ] },
  // (q-sim-reports)
  { key: "telecom", title: "SIM และอินเทอร์เน็ต", body: "ค่าบริการรายเดือนที่ใช้อยู่ตอนนี้", defs: [
    { kind: "telecom_cost", title: "ค่าใช้จ่าย SIM และอินเทอร์เน็ตต่อไซต์", icon: "tag", tone: "orange",
      body: "SIM และวงจรที่ใช้งานอยู่ จำนวนและค่าบริการต่อเดือนของแต่ละไซต์ พร้อมยอดรวม" },
  ] },
  // (CI.1)
  { key: "clients", title: "เครื่อง Client", body: "คะแนนความปลอดภัยของเครื่องที่ติดตั้ง agent", defs: [
    { kind: "client_security", title: "คะแนนความปลอดภัยเครื่อง Client", icon: "shield", tone: "teal",
      body: "ค่าเฉลี่ยบริษัท 10 เครื่องคะแนนต่ำสุด แยกแผนกและไซต์ เทียบเดือนก่อน" },
  ] },
];

const FULL_SHEETS = ["อุปกรณ์ทุกชิ้น ทุกช่องข้อมูล (รวมที่ลบแล้ว)", "ประวัติอุปกรณ์", "ประวัติทุกรายการ", "บันทึกระบบ", "คอมเมนต์", "แจ้งเตือน",
  "Software ทุกตาราง (ทะเบียน License รอบต่ออายุ seat การติดตั้ง ไฟล์แนบ ประวัติ)"];

/** one download: shows progress on the button, the file name when done, the server's reason when not */
function downloader(kind: ReportKind, format: () => ReportFormat, params: () => ReportParams, label = "ดาวน์โหลด", big = false) {
  const err = h("p", { class: "err", role: "alert", hidden: true });
  const done = h("p", { class: "rp-done", role: "status" });
  const b = button({ label, icon: "download", variant: "primary", size: big ? "md" : "sm", onClick: () => {
    err.hidden = true;
    done.textContent = "";
    b.setLoading(true);
    downloadReport(kind, format(), params())
      .then((name) => { done.textContent = `ดาวน์โหลด ${name} แล้ว`; })
      .catch((e: unknown) => { err.textContent = e instanceof ApiError ? e.message : "ออกรายงานไม่ได้"; err.hidden = false; })
      .finally(() => b.setLoading(false));
  } });
  b.dataset["act"] = "download";
  return { button: b, err, done };
}

const FMT_LABEL: Record<ReportFormat, string> = { xlsx: "Excel", csv: "CSV", pdf: "PDF" };

function reportCard(d: Def): HTMLElement {
  const p = d.params?.();
  let fmt: ReportFormat = "xlsx";
  const fmts = (d.formats ?? (["xlsx", "csv", "pdf"] as const)).map((f) => {
    const o = h("button", { type: "button", role: "radio", class: "rp-fmt-opt", "data-format": f, "aria-checked": String(f === fmt) },
      FMT_LABEL[f]);
    o.addEventListener("click", () => { fmt = f; for (const x of fmts) x.setAttribute("aria-checked", String(x === o)); });
    return o;
  });
  const dl = downloader(d.kind, () => fmt, () => p?.read() ?? {});
  return h("article", { class: "rp-card", "data-report": d.kind, "data-tone": d.tone },
    h("div", { class: "rp-card-head" }, h("span", { class: "rp-ic", "aria-hidden": "true" }, icon(d.icon, { size: 18 })), h("h4", {}, d.title)),
    h("p", { class: "rp-body" }, d.body), p?.el ?? null,
    h("div", { class: "rp-foot" }, h("div", { class: "rp-fmt", role: "radiogroup", "aria-label": `รูปแบบไฟล์ ${d.title}` }, ...fmts), dl.button),
    dl.err, dl.done);
}

function fullCard(isAdmin: boolean): HTMLElement {
  const sheets = h("ul", { class: "rp-sheets", "aria-label": "ในไฟล์มี" }, ...FULL_SHEETS.map((s) => h("li", {}, icon("check", { size: 14 }), s)));
  const text = h("div", { class: "rp-hero-text" },
    h("span", { class: "rp-eyebrow" }, "Export ฐานข้อมูล"),
    h("h3", {}, "ฐานข้อมูลทั้งหมด ในไฟล์ Excel เดียว"),
    h("p", { class: "rp-body" }, "อุปกรณ์ทุกชิ้นพร้อมข้อมูลทุกช่อง และประวัติการเปลี่ยนแปลง / log ทั้งหมด แยกเป็นแผ่นงาน พร้อมแผ่นสรุปจำนวน — ใช้เก็บสำรอง ส่งต่อ หรือตรวจสอบย้อนหลัง"),
    sheets);
  let side: HTMLElement;
  if (isAdmin) {
    const dl = downloader("full", () => "xlsx", () => ({}), "ดาวน์โหลด Excel", true);
    side = h("div", { class: "rp-hero-side" }, dl.button, h("small", {}, "เฉพาะ Admin · ไม่จำกัด 5,000 แถว · ถูกบันทึกไว้"), dl.err, dl.done);
  } else {
    side = h("div", { class: "rp-hero-side locked" }, h("span", { class: "rp-lock", "aria-hidden": "true" }, icon("lock", { size: 18 })),
      h("small", {}, "เฉพาะ Admin เท่านั้น — ขอให้ Admin ส่งออกให้"));
  }
  return h("article", { class: "rp-hero", "data-report": "full", "data-tone": "accent" },
    h("span", { class: "rp-hero-ic", "aria-hidden": "true" }, icon("database", { size: 28 })), text, side);
}

interface Tab { key: string; label: string; hint: string; icon: IconName; tone: string; make: () => { el: HTMLElement; dispose?: () => void } }
type User = { permissions?: readonly string[] };

export function createReportsPage(o: { onClose: () => void; user: User }): { el: HTMLElement; dispose(): void; route(): void } {
  const isAdmin = !!o.user.permissions?.includes("db.admin");
  const close = iconButton({ icon: "x", label: "ปิดหน้ารายงาน", onClick: () => o.onClose() });
  const exportsPanel = () => ({ el: h("div", { class: "rp-exports" }, ...GROUPS.map((g) => h("section", { class: "rp-group", "data-group": g.key, "aria-labelledby": `rp-g-${g.key}` },
    h("header", { class: "rp-group-head" }, h("h3", { id: `rp-g-${g.key}` }, g.title), h("span", {}, g.body)),
    h("div", { class: "rp-grid" }, ...g.defs.map(reportCard)))), fullCard(isAdmin),
    h("p", { class: "rp-note" }, icon("info", { size: 14 }),
      "รายงานแต่ละแบบออกได้ครั้งละไม่เกิน 5,000 แถว · PDF เป็นกระดาษ A4 (แนวนอนเมื่อมีหลายคอลัมน์) · Excel และ PDF มีหัวรายงาน และทุกการส่งออกถูกบันทึกไว้")) });
  // Q19: one module at a time; the address (/reports#ma) names the tab so the top search can link to it
  const TABS: Tab[] = [
    { key: "export", label: "ส่งออกรายงาน", hint: "Excel · CSV · PDF", icon: "download", tone: "accent", make: exportsPanel },
  ];
  const built = new Map<string, { el: HTMLElement; dispose?: () => void }>();
  const nav = h("div", { class: "rp-nav", role: "tablist", "aria-label": "หมวดรายงาน", "aria-orientation": "vertical" });
  const items = TABS.map((t) => {
    const tab = h("button", { type: "button", role: "tab", class: "rp-tab", id: `rp-tab-${t.key}`, "data-tab": t.key, "data-tone": t.tone,
      "aria-controls": `rp-panel-${t.key}`, "aria-selected": "false", tabindex: "-1" },
      h("span", { class: "rp-tab-ic", "aria-hidden": "true" }, icon(t.icon, { size: 18 })),
      h("span", { class: "rp-tab-text" }, h("span", { class: "rp-tab-label" }, t.label), h("small", {}, t.hint)));
    tab.addEventListener("click", () => show(t.key));
    const panel = h("div", { class: "rp-panel", role: "tabpanel", id: `rp-panel-${t.key}`, "data-panel": t.key, "aria-labelledby": `rp-tab-${t.key}`, hidden: true });
    return { t, tab, panel };
  });
  nav.append(...items.map((x) => x.tab));
  function show(key: string, focus = false): void {
    for (const { t, tab, panel } of items) {
      const on = t.key === key;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      panel.hidden = !on;
      if (on && !built.has(t.key)) { const p = t.make(); built.set(t.key, p); panel.append(p.el); }
      if (on && focus) tab.focus();
      // a phone shows the menu as a row that scrolls sideways: bring the chosen one to the middle (next frame:
      // on the first show the page is not laid out yet)
      if (on) requestAnimationFrame(() => {
        if (nav.scrollWidth <= nav.clientWidth) return;
        const n = nav.getBoundingClientRect(), r = tab.getBoundingClientRect();
        nav.scrollLeft += r.left + r.width / 2 - (n.left + n.width / 2);
      });
    }
    const hash = key === "export" ? "" : `#${key}`;
    if (location.hash !== hash) { history.replaceState(history.state, "", location.pathname + location.search + hash); window.dispatchEvent(new Event("itops:route")); } // the side rail follows
  }
  nav.addEventListener("keydown", (e) => {
    const step = ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>)[e.key];
    const at = items.findIndex((x) => x.tab.getAttribute("aria-selected") === "true");
    const next = items[step !== undefined ? (at + step + items.length) % items.length : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : -1];
    if (!next) return;
    e.preventDefault();
    show(next.t.key, true);
  });
  // UX.23: the address may be restored after this page is built (a deep link /reports#ma), so follow it again on route()
  const route = (): void => { const w = location.hash.slice(1); show(TABS.some((t) => t.key === w) ? w : "export"); };
  route();
  const el = h("section", { class: "page reports-page", "aria-labelledby": "reports-title" },
    h("header", { class: "page-head" }, h("span", { class: "page-icon" }, icon("download", { size: 20 })),
      h("div", { class: "rp-title" }, h("h2", { id: "reports-title", tabindex: "-1" }, "รายงาน"),
        h("span", {}, "เลือกหมวด แล้วดูข้อมูลหรือส่งออกได้ในที่เดียว")),
      h("span", { class: "sp" }), close),
    h("div", { class: "rp-layout" }, h("div", { class: "rp-side" }, nav), h("div", { class: "rp-main" }, ...items.map((x) => x.panel))));
  return { el, route, dispose: () => { for (const p of built.values()) p.dispose?.(); } };
}
