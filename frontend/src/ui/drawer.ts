import { type Comment, commentsApi } from "../api/comments";
import { floorsApi } from "../api/floors";
import { ApiError } from "../api/client";
import type { Asset, AssetType, Look, Placement, RackView } from "../api/types";
import { h } from "../lib/dom";
import { firstFreeSlot, neighbour } from "../lib/edit";
import { EVENT, IS_ASSET, LIFECYCLE, byWhen, dateOnly, dateTime, uRange } from "../lib/format";
import { typeIcon, vendorBadge } from "../lib/icons";
import type { StatusView } from "../api/monitor";
import { STATUS_TH } from "../lib/status";
import { button, icon } from "./kit";
import { close as closeDlg, dialog } from "./kit/dialog";
import { createMonitorTab } from "./monitor-tab";
import { createLinksTab } from "./links-tab";
import { revisionsApi } from "../api/revisions";
import { downloadLabels } from "../api/labels";
import { createRevisionList } from "./revision-list";

interface Opts {
  canEdit: boolean;
  /** who is looking — decides which comment controls show (the API checks again) */
  me?: { id: string; canComment: boolean; canModerate: boolean };
  types: Map<string, AssetType>;
  /** monitoring.config: add/edit checks and maintenance windows in the "การตรวจ" tab */
  canConfig?: boolean;
  /** revision.revert: the history tab offers "ย้อนกลับ" (the API checks again) */
  canRevert?: boolean;
  /** a check or window changed: the caller re-reads statuses */
  onMonitorChanged?: () => void;
  onClose: () => void;
  onSaved: (a: Asset) => void;
  onSelect: (assetId: string) => void;
  /** current placement (with version) of any asset on the floor — needed for move/rotate/swap */
  placementOf?: (assetId: string) => Placement | undefined;
  /** called after a layout change so the caller can reload the floor */
  onChanged?: () => Promise<void>;
  onDeleted?: (assetId: string) => void;
  /** other floors a floor-standing device can be sent to */
  otherFloors?: () => { id: string; name: string }[];
  onMoveFloor?: (assetId: string, floorId: string) => Promise<void>;
  /** the "การเชื่อมต่อ" tab shows these devices' cables' far ends; [] when it closes */
  onPeers?: (assetIds: string[]) => void;
  /** send this device to another site (given only where the user may and the site is open) */
  onTransfer?: (assetId: string) => void;
}

type Tab = "overview" | "asset" | "monitor" | "links" | "comments" | "history";
const TAB_LABEL: Record<Tab, string> = { overview: "ภาพรวม", asset: "ทรัพย์สิน", monitor: "การตรวจ", links: "การเชื่อมต่อ", comments: "คอมเมนต์", history: "ประวัติ" };
const FIELDS: [keyof Asset, string, string?][] = [
  ["name", "ชื่ออุปกรณ์"], ["asset_code", "รหัสทรัพย์สิน"], ["vendor", "ยี่ห้อ"], ["model", "รุ่น"],
  ["serial_no", "Serial No."], ["service_tag", "Service Tag"], ["ip_address", "IP Address"],
  ["mac_address", "MAC Address"], ["hostname", "Hostname"], ["os_firmware", "OS / Firmware"],
  ["custodian", "ผู้ดูแล / ผู้ถือครอง"], ["purchase_date", "วันที่ซื้อ", "date"], ["warranty_end", "หมดประกัน", "date"],
  ["purchase_price", "ราคา (บาท)", "number"],
  ["invoice_no", "อ้างอิงใบกำกับภาษี"], ["invoice_date", "วันที่ใบกำกับภาษี", "date"], ["notes", "หมายเหตุ", "textarea"],
];
/** types with a second 3D look (CR.4): the choice, and what "not chosen" does */
const LOOKS: Record<string, [value: "" | Look, label: string][]> = {
  printer: [["", "อัตโนมัติ (ตามชื่อ/รุ่น)"], ["standard", "เครื่องพิมพ์ตั้งโต๊ะ"], ["mfp", "เครื่องถ่ายเอกสาร (ตั้งพื้น)"]],
};
const lookLabel = (a: Asset) => LOOKS[a.type_code]?.find(([v]) => v === (a.look ?? ""))?.[1] ?? "";
const MONO = new Set(["asset_code", "serial_no", "service_tag", "ip_address", "mac_address"]);

// UX.54: the seed note (backend/app/seed/floor*.py) asks to fill in the code/model/SN/IP; someone who can't edit gets a plain fact
const SEED_ASK = /^(ข้อมูลตั้งต้นจากแบบ[^—]*?) — กรุณาเติม.*$/s;
/** what the seed note asks for (รหัสทรัพย์สิน/รุ่น/SN/IP), in the form's order */
const SEED_FIELDS = ["asset_code", "model", "serial_no", "ip_address"] as const;

export function createDrawer(opts: Opts) {
  const el = h("section", { class: "drawer", "aria-label": "รายละเอียดอุปกรณ์", "aria-live": "polite" });
  let asset: Asset | null = null;
  let where = "";
  let tab: Tab = "overview";
  let editing = false;
  let msg = "";
  let token = 0;
  let editMode = false;
  let deleting = false;
  // comments tab: loaded once per opened asset
  let comments: Comment[] | null = null;
  let commentsErr = "";
  let draft = "";
  let editingComment: string | null = null;
  let armedDelete: string | null = null;
  // floating-panel controls (P6.5): kept across re-renders
  let chrome: { header: Node[]; frame: Node[] } = { header: [], frame: [] };
  // live monitoring status: one node updated in place, so a poll never wipes a form being typed in
  const statusDt = h("dt", {}, "สถานะการทำงาน");
  const statusDd = h("dd", { "data-status": "", class: "status-dd" }, h("span", { class: "note" }, "ไม่ได้ตั้ง monitor"));
  let statusFor: string | null = null;
  let monitorEl: HTMLElement | null = null; // kept while the tab stays open, so a re-render doesn't reload it
  let linksEl: HTMLElement | null = null; // the same for "การเชื่อมต่อ"
  /** cables belong to devices on a network; a desk monitor or a TV has none to record */
  const hasLinks = (a: Asset) => opts.types.get(a.type_code)?.monitorable === true || ["fiber", "other", "rack", "mini_rack"].includes(a.type_code);
  function paintStatus(v: StatusView | null): void {
    if (!v) { statusDd.replaceChildren(h("span", { class: "note" }, "ไม่ได้ตั้ง monitor")); return; }
    const parts: Node[] = [h("span", { class: "dot-label" }, h("i", { class: "dot " + v.status, "aria-hidden": "true" }), STATUS_TH[v.status])];
    if (v.reason) parts.push(h("small", {}, v.reason));
    if (v.since) parts.push(h("small", {}, "ตั้งแต่ " + dateTime(v.since)));
    statusDd.replaceChildren(...parts);
  }

  const fail = (e: unknown) => {
    msg = e instanceof ApiError ? e.message : "ทำรายการไม่สำเร็จ";
    render();
  };
  async function act(fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
      msg = "";
      await opts.onChanged?.();
      render();
    } catch (e) {
      fail(e);
    }
  }

  const val = (v: unknown) => (v === null || v === undefined || v === "" ? h("span", { class: "note" }, "ยังไม่ระบุ") : String(v));

  function overview(a: Asset): Node[] {
    const t = opts.types.get(a.type_code);
    const nodes: Node[] = [
      h("dl", {},
        statusDt, statusDd,
        h("dt", {}, "ตำแหน่ง"), h("dd", {}, where || "ยังไม่ระบุตำแหน่ง"),
        h("dt", {}, "สถานะการใช้งาน"), h("dd", {}, LIFECYCLE[a.lifecycle] ?? a.lifecycle),
        h("dt", {}, "สถานะทรัพย์สิน"), h("dd", {}, assetTag(a.is_asset)),
        h("dt", {}, "IP Address"), h("dd", { class: "mono" }, val(a.ip_address)),
        h("dt", {}, "รุ่น"), h("dd", { class: "model" }, vendorBadge(a.vendor), val([a.vendor, a.model].filter(Boolean).join(" "))),
        h("dt", {}, "รหัสทรัพย์สิน"), h("dd", { class: "mono" }, val(a.asset_code))),
    ];
    if (a.notes && opts.canEdit && !a.deleted_at && SEED_ASK.test(a.notes)) { // UX.2: say it and offer the way to do it
      const fill = button({ label: "เติมข้อมูล", icon: "pencil", size: "sm", variant: "secondary",
        onClick: () => startEdit(SEED_FIELDS.find((k) => !a[k]) ?? "asset_code") });
      fill.dataset["act"] = "fill-seed";
      nodes.push(h("div", { class: "seed-note" }, h("p", { class: "note" }, a.notes), fill));
    } else if (a.notes) nodes.push(h("p", { class: "note" }, opts.canEdit ? a.notes : a.notes.replace(SEED_ASK, "$1 — ข้อมูลยังไม่ครบ")));
    if (editMode && opts.canEdit && !a.deleted_at) nodes.push(...editActions(a));
    if (opts.onTransfer && !a.deleted_at) {
      const t = button({ label: "โอนย้ายไซต์", icon: "arrow-right", size: "sm", variant: "secondary", onClick: () => opts.onTransfer?.(a.id) });
      t.dataset["act"] = "transfer-site";
      nodes.push(h("div", { class: "row" }, t));
    }
    if (t?.is_container) nodes.push(rackBox(a.id));
    return nodes;
  }

  function editActions(a: Asset): Node[] {
    const p = opts.placementOf?.(a.id);
    const out: Node[] = [];
    if (p?.mode === "floor" && p.floor_id && p.x_m !== null && p.y_m !== null) {
      const rot = h("button", { class: "btn", id: "rotate", type: "button" }, icon("rotate"), "หมุน 90° (R)");
      rot.addEventListener("click", () => void act(() => floorsApi.place(a.id, {
        mode: "floor", version: p.version, floor_id: p.floor_id, x_m: p.x_m, y_m: p.y_m, z_m: p.z_m ?? 0,
        rotation_deg: ((p.rotation_deg ?? 0) + 90) % 360, mount: p.mount })));
      out.push(h("div", { class: "row" }, rot));
      const floors = opts.otherFloors?.() ?? [];
      if (floors.length && opts.onMoveFloor) {
        const pick = h("select", { id: "move-floor", "aria-label": "ชั้นปลายทาง" },
          ...floors.map((f) => h("option", { value: f.id }, f.name)));
        const go = h("button", { class: "btn", id: "move-floor-btn", type: "button" }, "ย้ายไปชั้นนี้");
        go.addEventListener("click", () => {
          const target = pick.value;
          opts.onMoveFloor?.(a.id, target).catch(fail);
        });
        out.push(h("div", { class: "row move-floor" }, h("span", { class: "note" }, "ย้ายไปชั้นอื่น"), pick, go));
      }
    }
    if (p?.mode === "rack_u" && p.container_id && p.u_start && p.u_height) {
      const form = h("form", { id: "u-form", class: "row" },
        h("label", { class: "fld" }, "ตำแหน่ง U ล่างสุด",
          h("input", { name: "u_start", type: "number", min: "1", max: "60", value: String(p.u_start) })),
        h("button", { class: "btn", type: "submit" }, "ย้ายไป U นี้"));
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const u = Number(new FormData(form).get("u_start"));
        void act(() => floorsApi.place(a.id, { mode: "rack_u", version: p.version, container_id: p.container_id,
          u_start: u, u_height: p.u_height }));
      });
      out.push(form);
    }
    if (!deleting) {
      const del = h("button", { class: "btn dn", id: "delete", type: "button" }, icon("trash"), "ลบอุปกรณ์");
      del.addEventListener("click", () => { deleting = true; render(); });
      out.push(h("div", { class: "row" }, del));
    } else {
      const alert = h("p", { class: "err", role: "alert", id: "delete-err" });
      const form = h("form", { id: "delete-form", class: "form danger" },
        h("label", { class: "fld" }, "เหตุผลที่ลบ (เช่น จำหน่าย / ส่งคืน / ย้ายสาขา)",
          h("input", { name: "reason", maxlength: "500", autofocus: true, "aria-describedby": "delete-err" })),
        alert,
        h("div", { class: "row" }, h("button", { class: "btn dn", type: "submit" }, "ยืนยันลบ")));
      const cancel = h("button", { class: "btn", type: "button" }, "ยกเลิก");
      cancel.addEventListener("click", () => { deleting = false; render(); });
      form.lastElementChild?.append(cancel);
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const reason = String(new FormData(form).get("reason") ?? "").trim();
        if (reason.length < 2) { alert.textContent = "กรุณาระบุเหตุผลที่ลบ"; return; }
        floorsApi.deleteAsset(a.id, a.version, reason).then(async () => {
          deleting = false;
          hide();
          opts.onDeleted?.(a.id);
          await opts.onChanged?.();
        }).catch((err: unknown) => { alert.textContent = err instanceof ApiError ? err.message : "ลบไม่สำเร็จ"; });
      });
      out.push(form);
    }
    return out;
  }

  /** the two-line label above the rack in 3D; empty = no line */
  function rackLabelForm(r: RackView): HTMLElement {
    const form = h("form", { id: "rack-label", class: "form" },
      h("h4", {}, "ป้ายเหนือตู้"),
      h("input", { name: "title", value: r.title ?? "", maxlength: "80", placeholder: "บรรทัด 1 เช่น Main Server Rack", "aria-label": "ป้ายบรรทัด 1" }),
      h("input", { name: "subtitle", value: r.subtitle ?? "", maxlength: "80", placeholder: "บรรทัด 2 เช่น ตู้ Rack เซิร์ฟเวอร์หลัก", "aria-label": "ป้ายบรรทัด 2" }),
      h("button", { class: "btn", type: "submit" }, icon("tag"), "บันทึกป้าย"));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const f = new FormData(form);
      void act(() => floorsApi.rackLabel(r.asset.id, { title: String(f.get("title") ?? ""), subtitle: String(f.get("subtitle") ?? "") }));
    });
    return form;
  }

  function rackEditTools(r: RackView): Node[] {
    const mountable = [...opts.types.values()].filter((t) => t.rack_mountable && t.is_active);
    const form = h("form", { id: "add-to-rack", class: "form" },
      h("h4", {}, "เพิ่มอุปกรณ์เข้าตู้"),
      h("select", { name: "type_code", "aria-label": "ประเภท" },
        ...mountable.map((t) => h("option", { value: t.code }, `${t.name_th} (${t.default_u_height ?? 1}U)`))),
      h("input", { name: "name", placeholder: "ชื่ออุปกรณ์ (ไม่ใส่ก็ได้)", "aria-label": "ชื่ออุปกรณ์", maxlength: "200" }),
      h("button", { class: "btn pri", type: "submit" }, icon("plus"), "เพิ่มเข้าตู้ (ช่องว่างบนสุด)"));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const f = new FormData(form);
      const t = opts.types.get(String(f.get("type_code")));
      if (!t) return;
      const height = t.default_u_height ?? 1;
      const u = firstFreeSlot(r.free, height);
      if (u === null) { msg = `ไม่มีช่องว่างพอสำหรับ ${height}U ติดกัน`; render(); return; }
      const name = String(f.get("name") ?? "").trim() || `${t.name_th} ใหม่`;
      void act(async () => {
        const created = await floorsApi.createAsset({ name, type_code: t.code });
        await floorsApi.place(created.id, { mode: "rack_u", version: 0, container_id: r.asset.id, u_start: u, u_height: height });
        opts.onSelect(created.id);
      });
    });
    return [form];
  }

  function rackBox(rackId: string): HTMLElement {
    const box = h("div", { class: "rack-box" }, h("p", { class: "note" }, "กำลังโหลดข้อมูลตู้…"));
    const my = token;
    floorsApi.rack(rackId).then((r) => {
      if (my !== token) return;
      const rows: Node[] = [];
      const shown = [r.title, r.subtitle].filter(Boolean).join(" · ");
      if (shown) rows.push(h("p", { class: "rack-label" }, shown));
      if (r.u_capacity) {
        type Row = { top: number; node: Node };
        const list: Row[] = r.slots.map((s) => {
          const b = h("button", { class: "rrow", "data-id": s.asset_id },
            h("span", { class: "u" }, uRange(s.u_start, s.u_start + s.u_height - 1)), h("b", {}, s.name));
          b.addEventListener("click", () => opts.onSelect(s.asset_id));
          if (!(editMode && opts.canEdit)) return { top: s.u_start + s.u_height - 1, node: b };
          const mv = (dir: "up" | "down") => {
            const nb = neighbour(r.slots, s.asset_id, dir);
            const btn = h("button", { class: "mv", type: "button", [`data-${dir}`]: s.asset_id,
              "aria-label": dir === "up" ? "ย้ายขึ้น" : "ย้ายลง", title: dir === "up" ? "ย้ายขึ้น" : "ย้ายลง", disabled: !nb },
              icon(dir === "up" ? "arrow-up" : "arrow-down"));
            btn.addEventListener("click", () => {
              if (!nb) return;
              const va = opts.placementOf?.(s.asset_id)?.version;
              const vb = opts.placementOf?.(nb.asset_id)?.version;
              if (va === undefined || vb === undefined) return;
              void act(() => floorsApi.swap(rackId, { a: s.asset_id, a_version: va, b: nb.asset_id, b_version: vb }));
            });
            return btn;
          };
          return { top: s.u_start + s.u_height - 1, node: h("div", { class: "rrow-edit" }, b, mv("up"), mv("down")) };
        });
        for (const [lo, hi] of r.free) list.push({ top: hi, node: h("div", { class: "gap" }, `ว่าง ${uRange(lo, hi)} (${hi - lo + 1} U)`) });
        list.sort((x, y) => y.top - x.top);
        rows.push(meter(`ใช้ ${r.used_u}/${r.u_capacity} U · ว่าง ${r.u_capacity - r.used_u} U`, (r.used_u / r.u_capacity) * 100),
          h("h4", {}, "ลำดับอุปกรณ์ (บน → ล่าง)"), ...list.map((x) => x.node));
      } else {
        rows.push(h("p", { class: "note" }, "ตู้นี้ไม่แบ่งช่อง U"));
      }
      for (const c of r.contents) {
        const b = h("button", { class: "rrow", "data-id": c.asset_id }, h("span", { class: "u" }, "ในตู้"), h("b", {}, c.name));
        b.addEventListener("click", () => opts.onSelect(c.asset_id));
        rows.push(b);
      }
      if (editMode && opts.canEdit) rows.push(rackLabelForm(r));
      if (editMode && opts.canEdit && r.u_capacity) rows.push(...rackEditTools(r));
      box.replaceChildren(...rows);
    }).catch((e: unknown) => box.replaceChildren(h("p", { class: "err" }, e instanceof ApiError ? e.message : "โหลดข้อมูลตู้ไม่ได้")));
    return box;
  }

  function meter(label: string, pct: number): HTMLElement {
    return h("div", { class: "m" }, h("div", {}, h("span", {}, label)),
      h("i", { role: "img", "aria-label": label }, h("b", { style: `width:${Math.max(0, Math.min(100, pct))}%` })));
  }

  function assetView(a: Asset): Node[] {
    const dl = h("dl", {});
    for (const [k, label, kind] of FIELDS) {
      const v = a[k];
      dl.append(h("dt", {}, label), h("dd", { class: MONO.has(k) ? "mono" : "" },
        kind === "date" ? val(dateOnly(v as string | null)) : val(v)));
    }
    if (LOOKS[a.type_code]) dl.append(h("dt", {}, "รูปลักษณ์ 3D"), h("dd", {}, lookLabel(a)));
    dl.append(h("dt", {}, "สถานะทรัพย์สิน"), h("dd", {}, assetTag(a.is_asset)),
      h("dt", {}, "เพิ่มโดย"), h("dd", { class: "who" }, byWhen(a.created_by_name, a.created_at)),
      h("dt", {}, "แก้ล่าสุด"), h("dd", { class: "who" }, byWhen(a.updated_by_name, a.updated_at)));
    const nodes: Node[] = [dl];
    if (opts.canEdit && !a.deleted_at) {
      const b = h("button", { class: "btn pri", id: "edit-asset" }, icon("pencil"), "แก้ไขข้อมูล");
      b.addEventListener("click", () => startEdit());
      // Task 17: a sticker whose QR opens this device on a phone
      const label = h("button", { class: "btn", id: "asset-label", type: "button", title: "PDF ป้ายสติกเกอร์ A4 (21 ดวง/แผ่น)" },
        icon("qr-code"), "ป้าย QR");
      label.addEventListener("click", () => {
        downloadLabels([a.id]).catch((e: unknown) => { msg = e instanceof ApiError ? e.message : "พิมพ์ป้ายไม่ได้"; render(); });
      });
      nodes.push(h("div", { class: "row" }, b, label));
    }
    return nodes;
  }

  /** Open the edit form on the ทรัพย์สิน tab, the cursor in `field` (UX.2: the first one the seed note asks for; UX.28: the header) */
  function startEdit(field = "name"): void {
    tab = "asset"; editing = true; msg = ""; typedForm = null; editingComment = null; armedDelete = null;
    render();
    el.querySelector<HTMLElement>(`#asset-form [name="${field}"]`)?.focus();
  }

  /** UX.20: what the user typed in a save that failed; the form is built from it again (null = from the asset) */
  let typedForm: FormData | null = null;
  function assetForm(a: Asset): Node[] {
    const dv = (k: string, d: string): string => (typedForm?.has(k) ? String(typedForm.get(k)) : d);
    const form = h("form", { id: "asset-form", class: "form" });
    for (const [k, label, kind] of FIELDS) {
      const v = dv(k, a[k] === null || a[k] === undefined ? "" : String(a[k]));
      const input = kind === "textarea"
        ? h("textarea", { name: k }, v)
        : h("input", { name: k, value: v, type: kind ?? "text", step: kind === "number" ? "0.01" : undefined,
                       required: k === "name" });
      form.append(h("label", { class: "fld" }, label, input));
    }
    const lc = h("select", { name: "lifecycle" }, ...Object.entries(LIFECYCLE).map(([k, l]) =>
      h("option", { value: k, selected: k === dv("lifecycle", a.lifecycle) }, l)));
    form.append(h("label", { class: "fld" }, "สถานะการใช้งาน", lc));
    const own = h("select", { name: "is_asset" }, ...[true, false].map((v) =>
      h("option", { value: String(v), selected: String(v) === dv("is_asset", String(a.is_asset)) }, IS_ASSET(v))));
    form.append(h("label", { class: "fld" }, "สถานะทรัพย์สิน", own));
    const looks = LOOKS[a.type_code];
    if (looks) {
      form.append(h("label", { class: "fld" }, "รูปลักษณ์ 3D", h("select", { name: "look" },
        ...looks.map(([v, l]) => h("option", { value: v, selected: v === dv("look", a.look ?? "") }, l)))));
    }
    const cancel = h("button", { class: "btn", type: "button" }, "ยกเลิก");
    cancel.addEventListener("click", () => { editing = false; msg = ""; typedForm = null; render(); });
    form.append(h("p", { class: "err", role: "alert" }, msg), h("div", { class: "row" },
      h("button", { class: "btn pri", type: "submit" }, "บันทึก"), cancel));
    form.addEventListener("submit", (e) => { e.preventDefault(); void save(a, new FormData(form)); });
    return [form];
  }

  async function save(a: Asset, f: FormData): Promise<void> {
    const body: Record<string, unknown> = { version: a.version };
    for (const k of [...FIELDS.map((x) => x[0]), "lifecycle" as const]) {
      const next = String(f.get(k) ?? "").trim();
      const prev = a[k] === null || a[k] === undefined ? "" : String(a[k]);
      if (next !== prev) body[k] = next === "" ? null : next;
    }
    if (f.has("look") && String(f.get("look")) !== (a.look ?? "")) body["look"] = String(f.get("look")) || null;
    const isAsset = f.get("is_asset") === "true";
    if (f.has("is_asset") && isAsset !== a.is_asset) body["is_asset"] = isAsset;
    if (Object.keys(body).length === 1) { editing = false; render(); return; }
    try {
      asset = await floorsApi.updateAsset(a.id, body);
      editing = false;
      msg = "";
      typedForm = null;
      opts.onSaved(asset);
    } catch (e) {
      if (e instanceof ApiError && e.code === "VERSION_CONFLICT" && e.details["current"]) {
        asset = e.details["current"] as Asset;
        editing = false;
        typedForm = null;
        msg = e.message + " — แสดงข้อมูลล่าสุดแล้ว กรุณาแก้ไขอีกครั้ง";
      } else {
        msg = e instanceof ApiError ? e.message : "บันทึกไม่สำเร็จ";
        typedForm = f; // stay in edit mode with what was typed
      }
    }
    render();
  }

  /** every change with before → after, and revert; the older event log stays below */
  function history(a: Asset): Node[] {
    const my = token;
    const revs = createRevisionList({ canRevert: !!opts.canRevert, showEntity: false, empty: "ยังไม่มีรายการ",
      onReverted: () => { void opts.onChanged?.(); void api.show(a.id, where); } });
    revs.el.replaceChildren(h("li", { class: "note" }, "กำลังโหลดประวัติ…"));
    // the asset and its placement share the asset's id, so one query covers both
    revisionsApi.list({ entity_id: a.id, page_size: 50 })
      .then((p) => { if (my === token) revs.set(p.items); })
      .catch(() => { if (my === token) revs.el.replaceChildren(h("li", { class: "err" }, "โหลดประวัติไม่ได้")); });
    const list = h("ol", { class: "events" }, h("li", { class: "note" }, "กำลังโหลดประวัติ…"));
    floorsApi.events(a.id).then((evs) => {
      if (my !== token) return;
      list.replaceChildren(...(evs.length ? evs.map((ev) => {
        const keys = Object.keys(ev.after ?? ev.before ?? {});
        return h("li", { class: "ev" },
          h("b", {}, EVENT[ev.kind] ?? ev.kind),
          h("small", {}, ` · ${dateTime(ev.at)} · ${ev.user?.display_name ?? "ระบบ"}`),
          ev.reason ? h("div", {}, ev.reason) : null,
          keys.length && ev.kind !== "created" && ev.kind !== "imported" ? h("div", { class: "note" }, keys.join(", ")) : null);
      }) : [h("li", { class: "note" }, "ยังไม่มีประวัติ")]));
    }).catch(() => list.replaceChildren(h("li", { class: "err" }, "โหลดประวัติไม่ได้")));
    return [revs.el, h("details", { class: "ev-log" }, h("summary", {}, "บันทึกเหตุการณ์ (รวมก่อนมีระบบประวัติ)"), list)];
  }

  function assetTag(v: boolean): Node {
    return h("span", { class: "tag own " + (v ? "ok" : "") }, IS_ASSET(v));
  }

  async function loadComments(a: Asset): Promise<void> {
    const my = token;
    try {
      const list = await commentsApi.list(a.id);
      if (my !== token) return;
      comments = list;
      commentsErr = "";
    } catch (e) {
      if (my !== token) return;
      comments = [];
      commentsErr = e instanceof ApiError ? e.message : "โหลดคอมเมนต์ไม่ได้";
    }
    if (tab === "comments") render();
  }

  async function commentAct(a: Asset, fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
      commentsErr = "";
      editingComment = null;
      armedDelete = null;
      await loadComments(a);
    } catch (e) {
      commentsErr = e instanceof ApiError ? e.message : "ทำรายการไม่สำเร็จ";
      render();
    }
  }

  function commentForm(name: string, value: string, label: string, onSend: (text: string) => void,
                       onInput?: (text: string) => void, extra: Node[] = []): HTMLFormElement {
    const box = h("textarea", { name: "body", maxlength: "2000", rows: "3", "aria-label": label, required: true }, value);
    const count = h("small", { class: "note count" }, `${value.length}/2000`);
    box.addEventListener("input", () => { count.textContent = `${box.value.length}/2000`; onInput?.(box.value); });
    const form = h("form", { class: "form comment-form", id: name || undefined }, box,
      h("div", { class: "row" }, count, h("span", { class: "sp" }), ...extra,
        h("button", { class: "btn pri", type: "submit" }, icon("check"), label)));
    box.addEventListener("keydown", (e) => { // Ctrl/⌘+Enter sends
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); }
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = box.value.trim();
      if (text) onSend(text);
    });
    return form;
  }

  function commentItem(a: Asset, c: Comment): HTMLElement {
    const mine = opts.me?.id === c.author.id;
    const head = h("div", { class: "c-head" }, h("b", {}, c.author.display_name),
      h("small", {}, " · " + dateTime(c.created_at) + (c.edited_at && !c.deleted_at ? " · แก้ไขแล้ว" : "")));
    const li = h("li", { class: "comment" + (c.deleted_at ? " gone" : ""), "data-comment": c.id }, head);
    if (c.deleted_at) {
      li.append(h("p", { class: "note" }, "ข้อความถูกลบ" + (c.deleted_by_name ? ` (โดย ${c.deleted_by_name})` : "")));
      return li;
    }
    if (editingComment === c.id) {
      const cancel = h("button", { class: "btn", type: "button" }, "ยกเลิก");
      cancel.addEventListener("click", () => { editingComment = null; render(); });
      li.append(commentForm("", c.body ?? "", "บันทึก", (text) => void commentAct(a, () => commentsApi.edit(c.id, text)),
        undefined, [cancel]));
      return li;
    }
    li.append(h("p", { class: "c-body" }, c.body ?? "")); // plain text; links stay text
    const acts: Node[] = [];
    if (mine && opts.me?.canComment) {
      const e = h("button", { class: "btn sm ghost", type: "button", "data-act": "edit" }, icon("pencil"), "แก้ไข");
      e.addEventListener("click", () => { editingComment = c.id; armedDelete = null; render(); });
      acts.push(e);
    }
    if ((mine && opts.me?.canComment) || opts.me?.canModerate) {
      const armed = armedDelete === c.id;
      const d = h("button", { class: "btn sm " + (armed ? "dn" : "ghost"), type: "button", "data-act": "delete" },
        icon("trash"), armed ? "ยืนยันลบ?" : "ลบ");
      d.addEventListener("click", () => {
        if (!armed) { armedDelete = c.id; render(); return; }
        void commentAct(a, () => commentsApi.remove(c.id));
      });
      acts.push(d);
    }
    if (acts.length) li.append(h("div", { class: "row c-acts" }, ...acts));
    return li;
  }

  function commentsView(a: Asset): Node[] {
    if (comments === null) {
      void loadComments(a);
      return [h("p", { class: "note" }, "กำลังโหลดคอมเมนต์…")];
    }
    const nodes: Node[] = [];
    if (commentsErr) nodes.push(h("p", { class: "err", role: "alert" }, commentsErr));
    if (opts.me?.canComment && !a.deleted_at) {
      nodes.push(commentForm("comment-form", draft, "ส่งคอมเมนต์", (text) => void commentAct(a, async () => {
        await commentsApi.add(a.id, text);
        draft = "";
      }), (text) => { draft = text; }));
    }
    nodes.push(comments.length
      ? h("ol", { class: "comments" }, ...comments.map((c) => commentItem(a, c)))
      : h("p", { class: "note" }, "ยังไม่มีคอมเมนต์"));
    return nodes;
  }

  function render(): void {
    if (!asset) { el.classList.remove("on"); el.replaceChildren(); return; }
    const a = asset;
    const t = opts.types.get(a.type_code);
    const close = h("button", { class: "x", "aria-label": "ปิด", title: "ปิด" }, icon("x", { size: 18 }));
    const leave = () => { hide(); opts.onClose(); };
    close.addEventListener("click", () => { if (!dirty()) leave(); else void mayLeave().then((ok) => { if (ok) leave(); }); });
    if (tab === "links" && !hasLinks(a)) { tab = "overview"; opts.onPeers?.([]); }
    const tabs = (Object.keys(TAB_LABEL) as Tab[]).filter((k) => k !== "links" || hasLinks(a)).map((k) => {
      const label = k === "comments" && comments?.length ? `${TAB_LABEL[k]} (${comments.filter((c) => !c.deleted_at).length})` : TAB_LABEL[k];
      const b = h("button", { role: "tab", "data-tab": k, "aria-selected": String(tab === k) }, label);
      b.addEventListener("click", () => {
        if (k === "comments" && tab !== "comments") comments = null; // fresh list each time the tab opens
        if (k === "monitor" && tab !== "monitor") monitorEl = null;
        if (k === "links" && tab !== "links") linksEl = null;
        if (tab === "links" && k !== "links") opts.onPeers?.([]);
        tab = k; editing = false; typedForm = null; msg = ""; editingComment = null; armedDelete = null; render();
      });
      return b;
    });
    if (tab === "monitor" && (!monitorEl || monitorEl.dataset["asset"] !== a.id)) {
      monitorEl = createMonitorTab({ asset: a, canConfig: opts.canConfig ?? false, onChanged: () => opts.onMonitorChanged?.() });
      monitorEl.dataset["asset"] = a.id;
    }
    if (tab === "links" && (!linksEl || linksEl.dataset["asset"] !== a.id)) {
      linksEl = createLinksTab({ asset: a, canEdit: opts.canEdit && !a.deleted_at, onOpen: (id) => opts.onSelect(id),
        onPeers: (ids) => opts.onPeers?.(ids), onAssetChanged: () => void api.show(a.id, where) });
      linksEl.dataset["asset"] = a.id;
    }
    const content = tab === "overview" ? overview(a) : tab === "history" ? history(a) : tab === "comments" ? commentsView(a)
      : tab === "monitor" && monitorEl ? [monitorEl]
      : tab === "links" && linksEl ? [linksEl]
      : editing ? assetForm(a) : assetView(a);
    el.classList.add("on");
    const parts: (Node | null)[] = [
      h("div", { class: "dh" },
        h("span", { class: "tile", style: `--c:${t?.color ?? "#94a3b8"}`, "aria-hidden": "true" }, icon(typeIcon(a.type_code), { size: 20 })),
        h("div", {}, h("h2", {}, a.name), h("small", {}, t?.name_th ?? a.type_code)), editHead(a), ...chrome.header, close),
      a.deleted_at ? h("p", { class: "err" }, "อุปกรณ์นี้ถูกลบแล้ว: " + (a.delete_reason ?? "")) : null,
      fitTabs(h("div", { class: "dtabs", role: "tablist" }, ...tabs)),
      msg && !editing ? h("p", { class: "err", role: "alert" }, msg) : null,
      h("div", { class: "dbody" }, ...content), ...chrome.frame];
    el.replaceChildren(...parts.filter((x): x is Node => x !== null));
  }

  /** UX.28: "แก้ไขข้อมูล" on the header, so it is not 18 rows down the second tab */
  function editHead(a: Asset): HTMLElement | null {
    if (!opts.canEdit || a.deleted_at || (editing && tab === "asset")) return null;
    const b = h("button", { class: "dh-edit", type: "button", "aria-label": "แก้ไขข้อมูล", title: "แก้ไขข้อมูล", "data-act": "edit-head" },
      icon("pencil", { size: 18 }));
    b.addEventListener("click", () => startEdit());
    return b;
  }

  /** UX.1: the tab row scrolls sideways and is rebuilt on each render, which reset it to the start and hid a chosen tab on the
   *  right. Keep the chosen tab in view, fade the edge that still hides tabs, and let a mouse wheel scroll it. */
  function fitTabs(row: HTMLElement): HTMLElement {
    const edges = (): void => {
      row.classList.toggle("more-l", row.scrollLeft > 1);
      row.classList.toggle("more-r", row.scrollLeft + row.clientWidth < row.scrollWidth - 1);
    };
    row.addEventListener("scroll", edges, { passive: true });
    row.addEventListener("wheel", (e) => {
      if (row.scrollWidth <= row.clientWidth || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      row.scrollLeft += e.deltaY; e.preventDefault();
    }, { passive: false });
    requestAnimationFrame(() => { // after el.replaceChildren: the row has a size only once it is in the document
      const sel = row.querySelector<HTMLElement>("[aria-selected=true]");
      if (sel) {
        const pad = 24, l = sel.offsetLeft, r = l + sel.offsetWidth;
        if (l - pad < row.scrollLeft) row.scrollLeft = Math.max(0, l - pad);
        else if (r + pad > row.scrollLeft + row.clientWidth) row.scrollLeft = r + pad - row.clientWidth;
      }
      edges();
    });
    return row;
  }

  /** UX.40: typed-but-unsaved edits (also after a failed save) */
  function dirty(): boolean {
    const form = el.querySelector<HTMLFormElement>("#asset-form");
    if (!editing || !form) return false;
    if (typedForm) return true;
    return [...form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input, textarea, select")].some((c) =>
      c instanceof HTMLSelectElement ? [...c.options].some((o) => o.selected !== o.defaultSelected) : c.value !== c.defaultValue);
  }
  /** resolves true when leaving is fine: nothing typed, or the user chose to throw it away */
  function mayLeave(): Promise<boolean> {
    if (!dirty()) return Promise.resolve(true);
    return new Promise((done) => {
      const keep = h("button", { class: "btn pri", type: "button" }, "แก้ต่อ");
      const drop = h("button", { class: "btn", type: "button" }, "ทิ้งการแก้ไข");
      const dlg = dialog("ทิ้งการแก้ไข?", [h("p", {}, "มีข้อมูลที่พิมพ์ไว้แต่ยังไม่ได้บันทึก")], [drop, keep]);
      let answer = false;
      keep.addEventListener("click", () => closeDlg(dlg));
      drop.addEventListener("click", () => { answer = true; closeDlg(dlg); });
      dlg.addEventListener("close", () => done(answer));
      dlg.addEventListener("cancel", () => done(false));
      keep.focus();
    });
  }
  function hide(): void {
    token++; asset = null; deleting = false;
    if (tab === "links") opts.onPeers?.([]);
    render();
  }

  const api = {
    el,
    async show(assetId: string, location: string): Promise<void> {
      if (asset && asset.id !== assetId && !(await mayLeave())) return;
      const my = ++token;
      where = location;
      editing = false; typedForm = null;
      msg = "";
      if (asset?.id !== assetId) { comments = null; draft = ""; commentsErr = ""; }
      if (statusFor !== assetId) paintStatus(null);
      editingComment = null;
      armedDelete = null;
      try {
        const a = await floorsApi.asset(assetId);
        if (my !== token) return;
        asset = a;
      } catch (e) {
        if (my !== token) return;
        asset = null;
        el.classList.add("on");
        el.replaceChildren(h("p", { class: "err", role: "alert" }, e instanceof ApiError ? e.message : "โหลดข้อมูลไม่ได้"));
        return;
      }
      render();
    },
    hide() { if (!dirty()) hide(); else void mayLeave().then((ok) => { if (ok) hide(); }); },
    setEditMode(on: boolean) { editMode = on; deleting = false; msg = ""; render(); },
    /** re-render with fresh placements (after the floor reloads) */
    refresh() { render(); },
    get current() { return asset?.id ?? null; },
    /** extra header buttons and frame parts (minimise, resize grip) that survive re-renders */
    setChrome(c: { header: Node[]; frame: Node[] }) { chrome = c; render(); },
    /** the shell's poll: this device's status, or null when it has none */
    setStatus(v: StatusView | null) {
      if (v && asset && v.asset_id !== asset.id) return;
      statusFor = v?.asset_id ?? null;
      paintStatus(v);
    },
  };
  return api;
}
