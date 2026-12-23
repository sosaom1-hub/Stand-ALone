/**
 * Bulk import from our blank template: download the template, fill it in, choose the file, look at the
 * preview (new · already there · wrong, with the reason; headers the importer does not know), then import the
 * new rows (the server takes a backup first). Rows already there are skipped, never changed.
 */
import { ApiError, api } from "../api/client";
import { h } from "../lib/dom";
import { button, icon } from "./kit";
import { dialog } from "./kit/dialog";
import "../styles/repairs.css";

export type BulkKind = "software" | "software_catalog" | "licenses" | "sites" | "sims" | "circuits";
export interface BulkRow { row: number; status: "new" | "exists" | "error"; label: string; problems: string[] }
export interface BulkReport {
  new: number; exists: number; errors: number; created: number; unknown_headers: string[]; missing: string[];
  backup: string | null; rows: BulkRow[];
}

export const bulkApi = {
  templateUrl: (kind: string) => `/api/v1/bulk/${kind}/template`,
  run: (kind: BulkKind, file: File, commit: boolean) => api.upload<BulkReport>(`/bulk/${kind}?commit=${commit}`, file),
};

/** the "ดาวน์โหลด Template" link that goes beside every import */
export function templateLink(href: string): HTMLAnchorElement {
  return h("a", { class: "k-btn", "data-variant": "secondary", "data-size": "sm", "data-act": "template", href, download: "",
    title: "ไฟล์ Excel เปล่าพร้อมหัวคอลัมน์ แถวตัวอย่าง และแผ่นคำอธิบาย" },
  icon("download", { size: 14 }), h("span", { class: "k-btn-label" }, "ดาวน์โหลด Template")) as HTMLAnchorElement;
}

const WORD = { new: "ใหม่", exists: "มีแล้ว (ข้าม)", error: "ผิด" } as const;

export function openBulkImport(o: { kind: BulkKind; title: string; onDone: () => void }): HTMLDialogElement {
  const file = h("input", { type: "file", name: "sheet", accept: ".xlsx", class: "rr-file", "aria-label": `ไฟล์ Excel ${o.title}` }) as HTMLInputElement;
  const name = h("span", { class: "rr-drop-name" }, "เลือกไฟล์ .xlsx ที่กรอกจาก Template");
  const drop = h("label", { class: "rr-drop" }, icon("upload", { size: 22 }),
    h("span", { class: "rr-drop-text" }, name, h("small", {}, "ไม่เกิน 5 MB · แถวตัวอย่างถูกข้ามให้")), file);
  const out = h("div", { class: "rr-preview", "aria-live": "polite" });
  const msg = h("p", { class: "err", role: "alert" });
  const preview = button({ label: "ดูตัวอย่าง", icon: "eye", variant: "secondary", onClick: () => void run(false) });
  const commit = button({ label: "นำเข้า", variant: "primary", disabled: true, onClick: () => void run(true) });
  preview.setAttribute("data-act", "bulk-preview");
  commit.setAttribute("data-act", "bulk-commit");
  file.addEventListener("change", () => {
    name.textContent = file.files?.[0]?.name ?? "เลือกไฟล์ .xlsx ที่กรอกจาก Template";
    commit.disabled = true;
    out.replaceChildren();
  });

  async function run(go: boolean): Promise<void> {
    const f = file.files?.[0];
    msg.textContent = "";
    if (!f) { msg.textContent = "เลือกไฟล์ Excel ก่อน"; return; }
    const b = go ? commit : preview;
    b.setLoading(true);
    try {
      const res = await bulkApi.run(o.kind, f, go);
      b.setLoading(false); // before the state below: it would undo `disabled`
      out.replaceChildren(report(res, go));
      commit.disabled = go || res.new === 0 || res.missing.length > 0;
      const label = commit.querySelector(".k-btn-label");
      if (label) label.textContent = go ? "นำเข้าแล้ว" : `นำเข้า ${res.new} รายการ`;
      if (go) o.onDone();
    } catch (e) { b.setLoading(false); msg.textContent = e instanceof ApiError ? e.message : "อ่านไฟล์ไม่ได้"; }
  }

  const dlg = dialog(`นำเข้า${o.title}จาก Excel`, [
    h("ol", { class: "rr-steps" }, ...["ดาวน์โหลด Template แล้วกรอก", "เลือกไฟล์ แล้วดูตัวอย่าง", "นำเข้า (สำรองฐานข้อมูลก่อน)"].map((t) => h("li", {}, t))),
    h("div", { class: "row" }, templateLink(bulkApi.templateUrl(o.kind))), drop, msg, out,
  ], [preview, commit]);
  dlg.classList.add("bulk-dlg");
  return dlg;
}

function report(res: BulkReport, done: boolean): HTMLElement {
  const pill = (tone: string, label: string, n: number) => h("span", { class: "rr-res", "data-tone": tone }, h("b", {}, String(n)), ` ${label}`);
  const warn = [
    res.missing.length ? `ไม่มีคอลัมน์ที่ต้องกรอก: ${res.missing.join(", ")} — ใช้ Template` : "",
    res.unknown_headers.length ? `หัวคอลัมน์ที่ระบบไม่รู้จัก (ไม่นำเข้า): ${res.unknown_headers.join(", ")}` : "",
  ].filter(Boolean);
  return h("div", { class: "rr-result" },
    h("div", { class: "rr-res-row" }, pill("ok", done ? "นำเข้าแล้ว" : "จะนำเข้า", done ? res.created : res.new),
      pill("", "มีแล้ว (ข้าม)", res.exists), pill(res.errors ? "down" : "", "ผิด", res.errors)),
    ...warn.map((t) => h("p", { class: "err", "data-headers": "" }, t)),
    h("div", { class: "rr-table-wrap" }, h("table", { class: "rr-table" },
      h("thead", {}, h("tr", {}, ...["แถว", "รายการ", "ผล"].map((t) => h("th", {}, t)))),
      h("tbody", {}, ...res.rows.map((r) => h("tr", { "data-result": r.status },
        h("td", { class: "num" }, String(r.row)), h("td", {}, r.label || "—"),
        h("td", {}, h("span", { class: "rr-res-word", "data-result": r.status }, WORD[r.status]),
          ...r.problems.map((p) => h("small", { class: "rr-problem" }, p)))))))));
}
