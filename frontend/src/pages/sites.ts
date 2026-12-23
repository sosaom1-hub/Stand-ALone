/**
 * "ไซต์งาน": the company's sites.
 *  - /sites: every site (open / closed / all, a search), how many devices each holds, "+ เพิ่มไซต์" (site.manage);
 *    the map of Thailand above the list shows the same sites (ST.2, ui/thai-map.ts);
 *  - /sites/<code>: the site's facts, edit / close (site.manage) and reopen (site.reopen), its device counts, and the
 *    all-devices table locked to the site (search, filter, edit in place, export, QR labels, add a device to it).
 * The API checks every permission again.
 */
import { errText } from "../api/client";
import type { User } from "../api/auth";
import { HQ_ID, SITE_KIND_TH, SITE_STATUS_TH, type Site, type SiteIn, type SiteKind, sitesApi } from "../api/sites";
import { thaiDate, today } from "../lib/format";
import { h } from "../lib/dom";
import { openDepartments } from "../ui/departments-dialog";
import { PROVINCES, PROVINCE_OPTIONS } from "../lib/th-provinces";
import { button, icon, iconButton } from "../ui/kit";
import type { IconName } from "../ui/kit/icon";
import { openBulkImport } from "../ui/bulk-import";
import { close, dialog, formGroup } from "../ui/kit/dialog";
import { destinations, transferDialog, transferList } from "../ui/site-transfer";
import { createThaiMap } from "../ui/thai-map";
import { createAssetsPage } from "./assets";
import "../styles/software.css";

export type SiteFilter = "active" | "closed" | "all";
const n = (v: number) => v.toLocaleString("th-TH");

/** the site a /sites/<code> address points at, or null for the list */
export const siteCodeAt = (path: string): string | null => {
  const m = /^\/sites\/([A-Za-z0-9-]{1,16})$/.exec(path);
  return m?.[1] ? m[1].toUpperCase() : null;
};

/** the sites a filter and a search leave, in the API's order */
export function filterSites(list: Site[], f: SiteFilter, q: string): Site[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((s) => (f === "all" || s.status === f)
    && words.every((w) => `${s.code} ${s.name} ${PROVINCES[s.province_code ?? ""] ?? ""}`.toLowerCase().includes(w)));
}

export function createSitesPage(o: {
  user: User;
  onClose: () => void;
  onShowOnFloor: (level: number, assetId: string | null) => void;
}): { el: HTMLElement; refresh(): Promise<void>; show(code: string | null): void; dispose(): void } {
  const perm = (p: string) => !!o.user.permissions?.includes(p);
  const canManage = perm("site.manage");
  let sites: Site[] = [];
  let filter: SiteFilter = "active";
  let current: string | null = null;
  let table: ReturnType<typeof createAssetsPage> | null = null;

  const err = h("p", { class: "err", role: "alert" });
  const body = h("div", { class: "sites-body" });
  const el = h("section", { class: "page sites-page software-page", "aria-labelledby": "sites-title" }, err, body);

  // ---- the list -----------------------------------------------------------------------------------------
  const chips = h("div", { class: "rr-chips", role: "group", "aria-label": "สถานะไซต์" });
  const q = h("input", { type: "search", name: "q", class: "k-control", placeholder: "ค้นหา รหัส ชื่อ จังหวัด", "aria-label": "ค้นหาไซต์" }) as HTMLInputElement;
  q.addEventListener("input", () => paintList());
  const count = h("p", { class: "rr-count", "aria-live": "polite" });
  const rows = h("div", { class: "sw-rows", "data-sites": "" });
  const map = createThaiMap({ onOpen: (code) => go(code) }); // ST.2: the sites the list shows, on a map
  const add = canManage ? button({ label: "เพิ่มไซต์", icon: "plus", variant: "primary", size: "sm", onClick: () => siteDialog(null) }) : null;
  add?.setAttribute("data-act", "add-site");
  const bulkIn = canManage ? button({ label: "นำเข้า Excel", icon: "upload", size: "sm", variant: "secondary",
    onClick: () => openBulkImport({ kind: "sites", title: "ไซต์งาน", onDone: () => void refresh() }) }) : null;
  bulkIn?.setAttribute("data-act", "import-sites");
  const deps = perm("department.manage") ? button({ label: "หน่วยงาน", icon: "network", size: "sm", variant: "secondary",
    onClick: () => openDepartments() }) : null;
  deps?.setAttribute("data-act", "departments");
  const list = h("div", { class: "rr-board", "data-view": "sites" },
    h("header", { class: "page-head" }, h("span", { class: "page-icon" }, icon("map", { size: 20 })),
      h("div", { class: "rp-title" }, h("h2", { id: "sites-title", tabindex: "-1" }, "ไซต์งาน"),
        h("span", {}, "สำนักงานใหญ่ สาขา โกดัง และไซต์งานของบริษัท · อุปกรณ์ในแต่ละไซต์")),
      h("span", { class: "sp" }), iconButton({ icon: "x", label: "ปิดหน้าไซต์งาน", onClick: () => o.onClose() })),
    h("div", { class: "rr-toolbar" }, h("div", { class: "rr-toolbar-2" }, chips,
      h("span", { class: "sw-tools" }, h("label", { class: "rr-q" }, icon("search", { size: 16 }), q), deps, bulkIn, add))),
    map.el, count, rows);

  function paintList(): void {
    const opts: [SiteFilter, string][] = [["active", "เปิดอยู่"], ["closed", "จบแล้ว"], ["all", "ทั้งหมด"]];
    chips.replaceChildren(...opts.map(([k, label]) => {
      const b = h("button", { type: "button", class: "rr-chip", "data-filter": k, "aria-pressed": String(filter === k) },
        label, h("span", { class: "rr-chip-n" }, String(filterSites(sites, k, "").length)));
      b.addEventListener("click", () => { filter = k; paintList(); });
      return b;
    }));
    const shown = filterSites(sites, filter, q.value);
    count.textContent = `${n(shown.length)} จาก ${n(sites.length)} ไซต์`;
    rows.replaceChildren(...(shown.length ? shown.map(row) : [h("p", { class: "note lic-empty" }, "ไม่มีไซต์ที่ตรงกับตัวกรอง")]));
    map.set(shown);
  }

  function badges(s: Site): HTMLElement[] {
    return [h("span", { class: "sw-kind", "data-kind": s.kind }, SITE_KIND_TH[s.kind]),
      ...(s.status === "closed" ? [h("span", { class: "sw-status", "data-status": "closed" }, SITE_STATUS_TH.closed)] : [])];
  }

  function row(s: Site): HTMLElement {
    const b = h("button", { type: "button", class: "sw-row", "data-site": s.code },
      h("span", { class: "lic-name" }, h("b", {}, s.name), h("small", {}, [s.code, PROVINCES[s.province_code ?? ""]].filter(Boolean).join(" · "))),
      h("span", { class: "sw-badges" }, ...badges(s)),
      h("span", { class: "sw-what" }, s.in_scope === false ? "นอกขอบเขตบัญชีของคุณ" : `อุปกรณ์ ${n(s.devices)} · ทรัพย์สิน ${n(s.assets)}`),
      h("span", { class: "sw-end" }, s.closed_on ? `จบ ${thaiDate(s.closed_on)}` : s.opened_on ? `เปิด ${thaiDate(s.opened_on)}` : ""),
      icon("chevron-right", { size: 16 }));
    b.addEventListener("click", () => go(s.code));
    return b;
  }

  // ---- one site -----------------------------------------------------------------------------------------
  function tile(key: string, ic: IconName, label: string, value: number): HTMLElement {
    return h("div", { class: "rr-tile", "data-tile": key },
      h("div", { class: "rr-tile-top" }, h("span", { class: "rr-tile-ic" }, icon(ic, { size: 16 })), h("small", {}, label)), h("b", {}, n(value)));
  }

  function siteHead(s: Site): HTMLElement {
    const back = button({ label: "ไซต์ทั้งหมด", icon: "chevron-left", size: "sm", variant: "ghost", onClick: () => go(null) });
    back.dataset["act"] = "back";
    const fact = (label: string, value: string) => (value ? h("div", { class: "rj-fact" }, h("dt", {}, label), h("dd", {}, value)) : null);
    const msg = h("p", { class: "k-error", role: "alert" });
    const acts: HTMLElement[] = [];
    if (canManage && s.status === "active") {
      const edit = button({ label: "แก้ไข", icon: "pencil", size: "sm", onClick: () => siteDialog(s) });
      edit.dataset["act"] = "edit-site";
      acts.push(edit);
      if (s.id !== HQ_ID) {
        const end = button({ label: "จบไซต์", icon: "archive", size: "sm", variant: "ghost", onClick: () => closeDialog(s) });
        end.dataset["act"] = "close-site";
        acts.push(end);
      }
    }
    if (perm("site.reopen") && s.status === "closed") {
      const again = button({ label: "เปิดไซต์อีกครั้ง", icon: "undo", size: "sm", onClick: async () => {
        try { await sitesApi.reopen(s.id, s.version); await refresh(); } catch (e) { msg.textContent = errText(e, "เปิดไซต์ไม่ได้"); }
      } });
      again.dataset["act"] = "reopen-site";
      acts.push(again);
    }
    return h("div", { class: "sw-program", "data-site-page": s.code },
      h("div", { class: "sw-head" }, back, h("span", { class: "sp" }), iconButton({ icon: "x", label: "ปิดหน้าไซต์งาน", onClick: () => o.onClose() })),
      h("div", { class: "sw-title" }, h("h2", { id: "site-title", tabindex: "-1" }, s.name), h("span", { class: "sw-badges" }, ...badges(s))),
      h("section", { class: "sw-card", "aria-label": "ข้อมูลไซต์" },
        h("dl", { class: "rj-facts" }, fact("รหัส", s.code), fact("ประเภท", SITE_KIND_TH[s.kind]),
          fact("จังหวัด", PROVINCES[s.province_code ?? ""] ?? ""), fact("ที่อยู่", s.address),
          fact("ผู้ติดต่อ", [s.contact_name, s.contact_phone].filter(Boolean).join(" · ")),
          fact("วันเปิด", s.opened_on ? thaiDate(s.opened_on) : ""), fact("วันจบ", s.closed_on ? thaiDate(s.closed_on) : ""),
          fact(s.status === "closed" ? "เหตุผลที่จบ" : "เหตุผลที่จบครั้งก่อน", s.close_reason), fact("หมายเหตุ", s.notes)),
        acts.length ? h("div", { class: "lic-acts" }, ...acts) : null, msg),
      s.in_scope === false
        ? h("p", { class: "note", "data-out-of-scope": "" },
          `บัญชีของคุณดูอุปกรณ์ได้เฉพาะ ${sites.filter((x) => x.in_scope !== false).map((x) => x.name).join(", ")}`)
        : h("div", { class: "rr-stats" }, tile("devices", "package", "อุปกรณ์ทั้งหมด", s.devices), tile("assets", "tag", "เป็นทรัพย์สิน", s.assets),
          tile("non-assets", "box", "ไม่เป็นทรัพย์สิน", s.devices - s.assets)));
  }

  function siteView(s: Site): HTMLElement {
    table?.dispose();
    if (s.in_scope === false) { // UX.57: not the user's site - its name and facts only, no counts, transfers or devices
      table = null;
      return h("section", { class: "page assets-page", "aria-labelledby": "site-title" }, siteHead(s));
    }
    const moves = perm("site.transfer") && s.status === "active" && destinations(sites, s.id).length > 0;
    const head = h("div", {}, siteHead(s), transferList({ site: s, sites, canTransfer: perm("site.transfer"), onChange: () => void refresh() }));
    table = createAssetsPage({ user: o.user, onClose: o.onClose, onShowOnFloor: o.onShowOnFloor, site: s.id,
      prelude: { el: head, labelledBy: "site-title", path: `/sites/${s.code}` },
      ...(moves ? { transfer: (ids: string[]) => { transferDialog({ from: s, sites, assetIds: ids, onDone: () => void refresh() }); } } : {}) });
    void table.refresh();
    return table.el;
  }

  // ---- forms --------------------------------------------------------------------------------------------
  const inp = (name: string, attrs: Record<string, string | boolean | undefined> = {}) =>
    h("input", { name, class: "k-control", ...attrs }) as HTMLInputElement;
  const lbl = (text: string, control: HTMLElement, wide = false) =>
    h("label", { class: wide ? "k-field lic-wide" : "k-field" }, h("span", {}, text), control);

  function siteDialog(x: Site | null): void {
    const kinds = (Object.keys(SITE_KIND_TH) as SiteKind[]).filter((k) => k !== "hq" || x?.kind === "hq");
    const f = {
      code: inp("code", { required: true, maxlength: "16", pattern: "[A-Za-z0-9-]+", value: x?.code ?? "", placeholder: "เช่น RY01" }),
      name: inp("name", { required: true, maxlength: "200", value: x?.name ?? "", placeholder: "เช่น สาขาเชียงใหม่" }),
      kind: h("select", { name: "kind", class: "k-control", disabled: x?.kind === "hq" },
        ...kinds.map((k) => h("option", { value: k, selected: k === (x?.kind ?? "construction") }, SITE_KIND_TH[k]))) as HTMLSelectElement,
      province: h("select", { name: "province_code", class: "k-control" }, h("option", { value: "" }, "— ไม่ระบุ —"),
        ...PROVINCE_OPTIONS.map(([c, name]) => h("option", { value: c, selected: c === x?.province_code }, name))) as HTMLSelectElement,
      address: h("textarea", { name: "address", class: "k-control", maxlength: "2000" }, x?.address ?? "") as HTMLTextAreaElement,
      lat: inp("lat", { type: "number", step: "0.00001", min: "-90", max: "90", value: x?.lat?.toString() ?? "", placeholder: "เช่น 12.68" }),
      lon: inp("lon", { type: "number", step: "0.00001", min: "-180", max: "180", value: x?.lon?.toString() ?? "", placeholder: "เช่น 101.27" }),
      contact: inp("contact_name", { maxlength: "200", value: x?.contact_name ?? "" }),
      phone: inp("contact_phone", { maxlength: "40", type: "tel", value: x?.contact_phone ?? "" }),
      opened: inp("opened_on", { type: "date", value: x?.opened_on ?? "" }),
      notes: h("textarea", { name: "notes", class: "k-control", maxlength: "2000" }, x?.notes ?? "") as HTMLTextAreaElement,
    };
    const msg = h("p", { class: "k-error", role: "alert" });
    const save = button({ label: x ? "บันทึก" : "เพิ่มไซต์", variant: "primary", type: "submit" });
    const form = h("form", { class: "lic-form sw-form", id: `site-form-${x?.id ?? "new"}` },
      formGroup("ไซต์", lbl("รหัส *", f.code), lbl("ชื่อ *", f.name), lbl("ประเภท", f.kind), lbl("วันเปิด", f.opened)),
      formGroup("ที่ตั้ง", lbl("จังหวัด", f.province), lbl("ที่อยู่", f.address, true), lbl("ละติจูด", f.lat), lbl("ลองจิจูด", f.lon),
        h("p", { class: "k-hint lic-wide" }, "พิกัดไม่บังคับ — เว้นว่างแล้วหมุดบนแผนที่จะอยู่กลางจังหวัด")),
      formGroup("ผู้ติดต่อที่ไซต์", lbl("ชื่อ", f.contact), lbl("เบอร์โทร", f.phone)),
      formGroup("หมายเหตุ", lbl("หมายเหตุ", f.notes, true)), msg);
    save.setAttribute("form", form.id);
    const dlg = dialog(x ? `แก้ไข ${x.name}` : "เพิ่มไซต์งาน", [form], [save]);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const num = (i: HTMLInputElement) => (i.value.trim() === "" ? null : Number(i.value));
      const data: SiteIn = {
        code: f.code.value.trim(), name: f.name.value.trim(), province_code: f.province.value || null, address: f.address.value.trim(),
        lat: num(f.lat), lon: num(f.lon), contact_name: f.contact.value.trim(), contact_phone: f.phone.value.trim(),
        opened_on: f.opened.value || null, notes: f.notes.value.trim(),
        ...(f.kind.disabled ? {} : { kind: f.kind.value as SiteKind }),
      };
      if ((data.lat === null) !== (data.lon === null)) { msg.textContent = "ใส่ละติจูดและลองจิจูดคู่กัน หรือเว้นว่างทั้งคู่"; return; }
      save.setLoading(true);
      try {
        const saved = x ? await sitesApi.update(x.id, { ...data, version: x.version }) : await sitesApi.create(data);
        close(dlg);
        await load();
        go(saved.code);
      } catch (er) { msg.textContent = errText(er, "บันทึกไม่ได้"); }
      save.setLoading(false);
    });
  }

  function closeDialog(s: Site): void {
    const on = inp("closed_on", { type: "date", required: true, value: today() });
    const reason = h("textarea", { name: "reason", class: "k-control", required: true, minlength: "2", maxlength: "500" }) as HTMLTextAreaElement;
    const msg = h("p", { class: "k-error", role: "alert" });
    const save = button({ label: "จบไซต์", variant: "primary", type: "submit" });
    // ST.4: whatever is left can go on one transfer slip in the same step
    const moveTo = h("select", { name: "transfer_to_site_id", class: "k-control" }, h("option", { value: "" }, "ไม่โอน (ต้องไม่มีอุปกรณ์ค้าง)"),
      ...destinations(sites, s.id).map((x) => h("option", { value: x.id }, `${x.name} (${x.code})`))) as HTMLSelectElement;
    const form = h("form", { class: "lic-form sw-form", id: "site-close-form" },
      h("p", { class: "lic-wide" }, `ไซต์ที่จบแล้วยังอยู่ในระบบพร้อมประวัติ แต่แก้ไขไม่ได้ · ต้องไม่มีอุปกรณ์ที่ยังใช้งานค้างในไซต์ `
        + `(ตอนนี้มีอุปกรณ์ ${n(s.devices)} ชิ้น) — โอนทั้งหมดไปไซต์อื่นในขั้นนี้ หรือเปลี่ยนสถานะเป็นเลิกใช้/จำหน่ายก่อน`),
      lbl("วันจบ *", on), lbl("เหตุผล *", reason, true),
      ...(perm("site.transfer") && s.devices > 0 ? [lbl("โอนอุปกรณ์ที่เหลือทั้งหมดไปไซต์", moveTo, true)] : []), msg);
    save.setAttribute("form", form.id);
    const dlg = dialog(`จบไซต์ ${s.name}`, [form], [save]);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      save.setLoading(true);
      try {
        await sitesApi.close(s.id, { version: s.version, closed_on: on.value, reason: reason.value.trim(),
          ...(moveTo.value ? { transfer_to_site_id: moveTo.value } : {}) });
        close(dlg);
        await refresh();
      } catch (er) { msg.textContent = errText(er, "จบไซต์ไม่ได้"); }
      save.setLoading(false);
    });
  }

  // ---- which view, and its address ---------------------------------------------------------------------
  async function load(): Promise<void> {
    err.textContent = "";
    try { sites = await sitesApi.list(); } catch (e) { err.textContent = errText(e, "โหลดรายการไซต์ไม่ได้"); }
  }

  function go(code: string | null, push = true): void {
    current = code;
    const want = code ? `/sites/${code}` : "/sites";
    if (push && location.pathname !== want) {
      history.pushState({ itops: 1 }, "", want);
      window.dispatchEvent(new Event("itops:route")); // §37: the side rail follows
    }
    const site = code ? sites.find((s) => s.code === code) : undefined;
    if (site) { body.replaceChildren(siteView(site)); return; }
    table?.dispose();
    table = null;
    if (code && sites.length) err.textContent = `ไม่พบไซต์ ${code}`;
    paintList();
    body.replaceChildren(list);
  }

  async function refresh(): Promise<void> {
    await load();
    go(current, false);
  }

  return {
    el,
    refresh,
    show: (code) => { current = code; if (sites.length) go(code, false); },
    dispose: () => table?.dispose(),
  };
}
