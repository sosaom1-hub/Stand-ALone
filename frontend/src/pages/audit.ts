/**
 * Audit Log: audit_log and revisions of every module as one timeline, newest first. Filters by Bangkok dates,
 * person, module, action and free text; a row opens into each changed field before → after; sealed values read
 * "(เปลี่ยน)". Paged with "โหลดเพิ่ม" and a total, so nothing is cut silently; Excel takes the same filters.
 */
import { ApiError } from "../api/client";
import { type AuditItem, type AuditQuery, auditApi } from "../api/audit";
import { h } from "../lib/dom";
import { SITE_KIND_TH, SITE_STATUS_TH } from "../api/sites";
import { LIFECYCLE, dateOnly, dateTime } from "../lib/format";
import { type IconName, button, icon, iconButton } from "../ui/kit";

const PAGE = 50;
export const MODULE_TH: Record<string, string> = {
  assets: "ทรัพย์สิน", asset_placements: "ตำแหน่งอุปกรณ์", rooms: "ห้อง", fixtures: "วัตถุบนผัง", floors: "ชั้น", buildings: "อาคาร",
  monitor_checks: "การตรวจ", network_links: "สายเชื่อมต่อ", departments: "หน่วยงาน", users: "ผู้ใช้", sites: "ไซต์งาน",
  reports: "รายงาน", notify_settings: "การแจ้งเตือน", floor_plan_images: "ภาพแบบแปลน", backups: "ฐานข้อมูล",
  alerts: "แจ้งเตือนอุปกรณ์", asset_comments: "คอมเมนต์อุปกรณ์", database: "ตรวจฐานข้อมูล", keys: "กุญแจเข้ารหัส",
  maintenance_windows: "ช่วงปิดปรับปรุง", notify_outbox: "คิวส่งแจ้งเตือน", racks: "ตู้ Rack", revisions: "ประวัติการแก้ไข",
  site_transfers: "ใบย้ายไซต์",
};
const SEALED = new Set(["[redacted]", "changed"]);
const moduleTh = (m: string) => MODULE_TH[m] ?? m;
// q-audit-polish: what was done, in Thai; the code stays in the tooltip. Exact codes first, then by their ending.
const ACTION_TH: Record<string, string> = {
  login: "เข้าระบบ", logout: "ออกจากระบบ", login_failed: "เข้าระบบไม่สำเร็จ", sso_failed: "เข้าระบบด้วยบัญชีบริษัทไม่สำเร็จ", password_changed: "เปลี่ยนรหัสผ่าน",
  password_reset: "รีเซ็ตรหัสผ่าน", report_export: "ส่งออกรายงาน", labels_print: "พิมพ์ป้าย", restore: "กู้คืน", revert: "ย้อนกลับ",
  members: "จัดอุปกรณ์ในหน่วยงาน", alert_open: "เปิดการแจ้งเตือน", db_check: "ตรวจฐานข้อมูล",
};
// UX.25: codes in a row's details (login reason, track kind/stage) in Thai; the code stays in the tooltip
const CODE_TH: Record<string, string> = {
  "bad_password": "รหัสผ่านไม่ถูกต้อง", locked: "บัญชีถูกล็อก", locked_now: "บัญชีถูกล็อก (เพิ่งล็อก)", expired: "บัญชีหมดอายุ",
  va_ip: "IP ไม่อยู่ในวงที่อนุญาต", unknown_or_inactive: "ไม่พบบัญชีหรือปิดใช้งาน" };
const ACTION_END: [RegExp, string][] = [
  [/(^|_)(create|created|add|added|new)$/, "สร้าง"], [/(^|_)(update|updated|edit)$/, "แก้ไข"],
  [/(^|_)(delete|deleted|removed|remove)$/, "ลบ"], [/(^|_)(moved|move)$/, "ย้าย"], [/(^|_)(close|closed)$/, "ปิด"],
  [/(^|_)(reopen)$/, "เปิดใหม่"], [/(^|_)(issued|issue)$/, "ออกเอกสาร"], [/(^|_)(export)$/, "ส่งออก"], [/(^|_)(import|imported)$/, "นำเข้า"],
];
const actionTh = (a: string) => ACTION_TH[a] ?? ACTION_END.find(([re]) => re.test(a))?.[1] ?? a;
const FIELD_TH: Record<string, string> = {
  position: "ตำแหน่ง", phone: "เบอร์โทร", email: "อีเมล", mobile: "มือถือ", mobile_company: "มือถือบริษัท", name: "ชื่อ",
  full_name: "ชื่อ-นามสกุล", full_name_en: "ชื่อ (อังกฤษ)", nickname: "ชื่อเล่น", code: "รหัส", emp_code: "รหัสพนักงาน",
  status: "สถานะ", notes: "หมายเหตุ", department_id: "หน่วยงาน", site_id: "ไซต์", location: "ที่ตั้ง", ext: "เบอร์ภายใน",
  start_on: "วันเริ่มงาน", end_on: "วันสุดท้าย", kind: "ชนิด", parent_id: "สังกัด", operator_name: "ผู้ตรวจ", opacity: "ความทึบ",
  asset_code: "รหัสทรัพย์สิน", serial_no: "S/N", ip_address: "IP", hostname: "ชื่อเครื่อง", room_id: "ห้อง", floor_id: "ชั้น",
  is_active: "ใช้งาน", display_order: "ลำดับ", doc_no: "เลขที่เอกสาร", person: "ผู้รับ", username: "ชื่อผู้ใช้", role: "สิทธิ์",
  // q-audit-readable: every asset / site / employee / license field
  type_code: "ประเภท", vendor: "ผู้ผลิต", model: "รุ่น", service_tag: "Service Tag", mac_address: "MAC", os_firmware: "OS/Firmware",
  custodian: "ผู้ดูแล", holder_employee_id: "ผู้ถือครอง", holder: "ผู้ถือครอง (ข้อความ)", purchase_date: "วันที่ซื้อ",
  warranty_end: "ประกันหมด", purchase_price: "ราคาซื้อ", invoice_no: "เลขที่ใบแจ้งหนี้", invoice_date: "วันที่ใบแจ้งหนี้",
  lifecycle: "สถานะการใช้งาน", is_asset: "เป็นทรัพย์สิน", extra: "ข้อมูลเพิ่มเติม", delete_reason: "เหตุผลที่ลบ", deleted_at: "ลบเมื่อ",
  province_code: "จังหวัด", address: "ที่อยู่", lat: "ละติจูด", lon: "ลองจิจูด", contact_name: "ผู้ติดต่อ", contact_phone: "เบอร์ผู้ติดต่อ",
  opened_on: "วันเปิด", closed_on: "วันปิด", close_reason: "เหตุผลที่ปิด", sort: "ลำดับ", employee_id: "พนักงาน",
  software_id: "Software", product: "ผลิตภัณฑ์", edition: "รุ่น (Edition)", per: "นับสิทธิ์", seats: "จำนวนสิทธิ์", key_hint: "Key (ท้าย)",
  starts_on: "เริ่ม", ends_on: "หมดอายุ", auto_renew: "ต่ออายุอัตโนมัติ", cost: "ราคา", currency: "สกุลเงิน", po_no: "เลขที่ PO",
  supplier: "ผู้ขาย", active: "ใช้งาน", publisher: "ผู้พัฒนา", category: "หมวด", commercial_use: "ใช้เชิงพาณิชย์", terms_url: "ลิงก์เงื่อนไข",
  approved_by: "ผู้อนุมัติ", approved_on: "วันอนุมัติ", approval_note: "หมายเหตุการอนุมัติ", user_id: "ผู้ใช้",
};
// module-specific codes first ("sites.kind"), then by field alone
const VALUE_TH: Record<string, Record<string, string>> = {
  lifecycle: LIFECYCLE, "sites.kind": SITE_KIND_TH, "sites.status": SITE_STATUS_TH,
};
// what a create says on its collapsed row, in this order of preference
const SUMMARY = ["type_code", "kind", "status", "vendor", "model", "position", "department_id", "site_id", "product", "per"];

function show(v: unknown, module = "", field = ""): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "ใช่" : "ไม่ใช่";
  if (typeof v === "string") {
    if (SEALED.has(v)) return "(เปลี่ยน)";
    const th = (VALUE_TH[`${module}.${field}`] ?? VALUE_TH[field])?.[v];
    if (th) return th;
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return dateOnly(v);
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return dateTime(v);
    return v;
  }
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

/** q-audit-readable: a create reads at a glance, so opening it is optional */
function summary(i: AuditItem): string {
  if (actionTh(i.action) !== "สร้าง") return "";
  return i.changes.filter((c) => SUMMARY.includes(c.field) && c.after !== null && c.after !== "")
    .sort((a, b) => SUMMARY.indexOf(a.field) - SUMMARY.indexOf(b.field)).map((c) => show(c.after, i.module, c.field)).filter((v) => !i.target.includes(v)).slice(0, 3).join(" · ");
}

/** Where the row's subject lives, when it has a page of its own. */
function link(i: AuditItem): string | null {
  if (i.module === "assets" && i.target) return `/assets?q=${encodeURIComponent(i.target.split(" · ")[0] ?? "")}`;
  return null;
}

function row(i: AuditItem): HTMLElement {
  const to = link(i);
  const name = i.target || (i.target_id ? `${moduleTh(i.module)} #${i.target_id.slice(0, 8)}` : "");
  const target = to ? h("a", { href: to, "data-link": "" }, name) : name;
  const sum = summary(i);
  return h("details", { class: "au-row", "data-audit": `${i.source}-${i.id}` },
    h("summary", {},
      h("time", { datetime: i.at }, dateTime(i.at)),
      h("span", { class: "au-who" }, i.user_name ?? "ระบบ"),
      h("span", { class: "au-mod" }, moduleTh(i.module)),
      h("span", { class: "au-act", title: i.action }, actionTh(i.action)),
      h("span", { class: "au-target" }, target, sum ? h("span", { class: "au-sum" }, sum) : "")),
    i.changes.length
      ? h("table", { class: "au-diff" },
        h("thead", {}, h("tr", {}, h("th", {}, "ฟิลด์"), h("th", {}, "ก่อน"), h("th", {}, "หลัง"))),
        h("tbody", {}, ...i.changes.map((c) => h("tr", {}, h("td", { title: c.field }, FIELD_TH[c.field] ?? c.field), h("td", {}, show(c.before, i.module, c.field)), h("td", {}, show(c.after, i.module, c.field))))))
      : h("p", { class: "note" }, "ไม่มีรายละเอียดฟิลด์"),
    Object.keys(i.extra).length ? h("p", { class: "note" }, ...Object.entries(i.extra).flatMap(([k, v], n) => [n ? " · " : "",
      h("span", { title: `${k}: ${String(v)}` }, `${FIELD_TH[k] ?? k}: ${typeof v === "string" ? CODE_TH[v] ?? show(v) : show(v)}`)])) : "");
}

export function createAuditPage(o: { onClose: () => void }): { el: HTMLElement; refresh(): Promise<void> } {
  let shown = 0;
  let page = 1;
  let seq = 0;
  const sel = (name: string, label: string, all: string) =>
    h("select", { name, class: "k-control", "aria-label": label }, h("option", { value: "" }, all));
  const person = sel("user", "ผู้ใช้", "ทุกคน");
  const mod = sel("module", "โมดูล", "ทุกโมดูล");
  const act = sel("action", "การกระทำ", "ทุกการกระทำ");
  const from = h("input", { type: "date", name: "from", class: "k-control", "aria-label": "ตั้งแต่วันที่" });
  const to = h("input", { type: "date", name: "to", class: "k-control", "aria-label": "ถึงวันที่" });
  const q = h("input", { type: "search", name: "q", class: "k-control", maxlength: "100", placeholder: "รหัส ชื่อ หรือค่าที่เปลี่ยน",
    "aria-label": "ค้นหา" });
  const count = h("span", { class: "hist-count", "data-count": "", role: "status" });
  const msg = h("p", { class: "err", role: "alert", hidden: true });
  const list = h("div", { class: "au-list" });
  const exp = h("a", { class: "k-btn", "data-variant": "secondary", "data-size": "sm", "data-export": "", download: "" },
    icon("download", { size: 14 }), "Excel");
  const more = button({ label: "โหลดเพิ่ม", size: "sm", variant: "secondary", onClick: () => void load(true) });
  more.dataset["more"] = "";
  more.hidden = true;

  const filters = (): AuditQuery => ({ from: from.value, to: to.value, user: person.value, module: mod.value, action: act.value,
    q: q.value.trim() });

  async function load(append: boolean): Promise<void> {
    const my = ++seq;
    const p = append ? page + 1 : 1;
    const f = filters();
    exp.setAttribute("href", auditApi.exportUrl(f));
    msg.hidden = true;
    more.setLoading(append);
    try {
      const res = await auditApi.list({ ...f, ...(p > 1 ? { page: p } : {}), page_size: PAGE });
      if (my !== seq) return;
      page = p;
      if (append) list.append(...res.items.map(row)); else list.replaceChildren(...res.items.map(row));
      shown = (append ? shown : 0) + res.items.length;
      if (!shown) list.replaceChildren(h("p", { class: "note" }, "ไม่พบรายการตามตัวกรองนี้"));
      count.textContent = `${res.total.toLocaleString("th-TH")} รายการ`;
      more.hidden = shown >= res.total;
    } catch (e) {
      if (my !== seq) return;
      msg.textContent = e instanceof ApiError ? e.message : "โหลด Audit Log ไม่ได้";
      msg.hidden = false;
    } finally {
      more.setLoading(false);
    }
  }
  for (const c of [person, mod, act, from, to, q]) c.addEventListener("change", () => void load(false));

  async function loadOptions(): Promise<void> {
    try {
      const x = await auditApi.options();
      person.append(...x.users.map((u) => h("option", { value: u.id }, u.name)));
      mod.append(...x.modules.map((m) => h("option", { value: m }, moduleTh(m))));
      act.append(...x.actions.map((a) => h("option", { value: a, title: a }, actionTh(a))));
    } catch { /* the filters just offer "ทั้งหมด" */ }
  }

  const close = iconButton({ icon: "x", label: "ปิด Audit Log", onClick: () => o.onClose() });
  const f = (label: string, ic: IconName, c: HTMLElement) => h("label", { class: "hist-f" }, h("span", {}, icon(ic, { size: 13 }), label), c);
  const el = h("section", { class: "page history-page audit-page", "aria-labelledby": "audit-title" },
    h("header", { class: "page-head" }, h("span", { class: "page-icon" }, icon("history", { size: 20 })),
      h("div", { class: "rp-title" }, h("h2", { id: "audit-title", tabindex: "-1" }, "Audit Log"),
        h("span", {}, "ใคร ทำอะไร แก้อะไร ทุกโมดูล · เก็บตลอด ไม่ลบ")),
      h("span", { class: "sp" }), exp, close),
    h("div", { class: "hist-filters", role: "group", "aria-label": "ตัวกรอง" },
      f("ค้นหา", "search", q), f("ผู้ใช้", "user", person), f("โมดูล", "layers", mod), f("การกระทำ", "pencil", act),
      h("div", { class: "hist-f" }, h("span", {}, icon("calendar", { size: 13 }), "ตั้งแต่ – ถึง"),
        h("span", { class: "hist-dates" }, from, h("span", { "aria-hidden": "true" }, "–"), to)),
      h("div", { class: "hist-f end" }, count)),
    msg, list, h("div", { class: "hist-more" }, more));

  return { el, refresh: async () => { await Promise.all([loadOptions(), load(false)]); } };
}
