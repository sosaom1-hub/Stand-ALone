/**
 * "นำเข้าข้อมูล": upload FM-IT-01-01 → read the dry-run → tick the items to bring in
 * → confirm. The server backs the database up before it writes and refuses a file it has already taken.
 * Every value from the file is set as text.
 */
import { errText } from "../api/client";
import { type ImportItem, type ImportJob, importsApi, isDemoJob } from "../api/imports";
import { h } from "../lib/dom";
import { dateTime } from "../lib/format";
import { button, icon, iconButton } from "../ui/kit";
import { createSteps, guide, templates } from "./import-guide";

const FIELD_TH: Record<string, string> = {
  hostname: "ชื่อเครื่อง", custodian: "ผู้ถือครอง", asset_code: "รหัสทรัพย์สิน", purchase_date: "วันที่ซื้อ", invoice_no: "อ้างอิงใบกำกับภาษี", invoice_date: "วันที่ใบกำกับภาษี",
  warranty_end: "หมดประกัน", purchase_price: "ราคา", model: "รุ่น", vendor: "ยี่ห้อ", serial_no: "Serial",
  service_tag: "Service Tag", ip_address: "IP", notes: "หมายเหตุ",
};
const src = (i: ImportItem) => i.source.map((s) => `${s.sheet} แถว ${s.row}`).join(", ");

export function createImportPage(o: { onClose: () => void }): { el: HTMLElement } {
  let job: ImportJob | null = null;
  const include = new Set<string>();
  let armed = false;
  let busy = false;
  const msg = h("p", { class: "err", role: "alert", hidden: true });
  const body = h("div", { class: "import-body" });
  const say = (text: string | null) => { msg.textContent = text ?? ""; msg.hidden = !text; };

  const steps = createSteps();
  const fileIn = h("input", { type: "file", id: "import-file", accept: ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    class: "sr-only" });
  const pick = h("label", { for: "import-file", class: "btn pri" }, icon("upload"), "เลือกไฟล์ทะเบียนทรัพย์สิน (.xlsx)");
  function check(f: File): void {
    if (busy) return;
    if (!/\.xlsx$/i.test(f.name)) { say("ต้องเป็นไฟล์ .xlsx — ถ้าเป็น .xls หรือ CSV ให้เปิดใน Excel แล้ว Save As เป็น Excel Workbook"); return; }
    busy = true;
    say(null);
    include.clear();
    armed = false;
    steps.set(2);
    drop.dataset["state"] = "busy";
    body.replaceChildren(h("div", { class: "imp-checking", role: "status" }, h("span", { class: "imp-spin", "aria-hidden": "true" }),
      h("span", {}, "กำลังตรวจ ", h("b", {}, f.name), "…")));
    importsApi.dryRun(f).then((j) => { job = j; render(); })
      .catch((e: unknown) => { job = null; body.replaceChildren(); say(errText(e)); steps.set(1); paintStart(); })
      .finally(() => { busy = false; fileIn.value = ""; delete drop.dataset["state"]; });
  }
  fileIn.addEventListener("change", () => { const f = fileIn.files?.[0]; if (f) check(f); });

  // drop zone: the whole hero takes a dragged workbook
  const drop = h("div", { class: "imp-drop" },
    h("span", { class: "imp-drop-ic" }, icon("upload", { size: 26 })),
    h("b", {}, "ลากไฟล์ .xlsx มาวางที่นี่"),
    h("small", {}, "หรือ"), pick,
    h("small", { class: "imp-drop-meta" }, ".xlsx ไม่เกิน 20MB · ตรวจก่อน ยังไม่บันทึก"));
  let depth = 0;
  const hero = h("div", { class: "imp-hero" },
    h("div", { class: "imp-hero-text" },
      h("span", { class: "imp-eyebrow" }, "ทะเบียนทรัพย์สิน · Excel"),
      h("h3", {}, "นำเข้าทะเบียนอุปกรณ์ IT จาก Excel"),
      h("p", {}, "อัปโหลดทะเบียน ระบบจะตรวจทุกแถวให้ดูก่อน — รวมแถวซ้ำข้ามชีต แยกของสาขา และบอกเซลล์ที่อ่านไม่ได้ ยังไม่มีอะไรถูกบันทึกจนกว่าคุณจะกดยืนยัน"),
      h("ul", { class: "imp-trust" },
        h("li", {}, icon("search", { size: 14 }), "ตรวจก่อนทุกครั้ง"),
        h("li", {}, icon("database", { size: 14 }), "สำรองฐานข้อมูลก่อนเขียน"),
        h("li", {}, icon("shield", { size: 14 }), "ไม่เขียนทับของเดิม"),
        h("li", {}, icon("lock", { size: 14 }), "ไฟล์เดิมนำเข้าซ้ำไม่ได้"))),
    drop);
  hero.addEventListener("dragenter", (e) => { e.preventDefault(); depth++; hero.classList.add("is-over"); });
  hero.addEventListener("dragover", (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; });
  hero.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; hero.classList.remove("is-over"); } });
  hero.addEventListener("drop", (e) => {
    e.preventDefault();
    depth = 0;
    hero.classList.remove("is-over");
    const f = e.dataTransfer?.files?.[0];
    if (f) check(f);
  });

  // getting started: the starter workbooks and the how-to; folded away once a file is being read
  const start = h("div", { class: "imp-start" }, templates(), guide());
  const helpBtn = button({ label: "วิธีใช้งาน & ไฟล์ตัวอย่าง", icon: "help", variant: "ghost", size: "sm", id: "import-help",
    onClick: () => { start.hidden = !start.hidden; helpBtn.setAttribute("aria-expanded", String(!start.hidden)); } });
  helpBtn.setAttribute("aria-controls", "import-start");
  start.id = "import-start";
  function paintStart(): void {
    const has = job !== null;
    helpBtn.hidden = !has;
    start.hidden = has;
    helpBtn.setAttribute("aria-expanded", String(!start.hidden));
  }

  function total(key: string, label: string, hint: string, tone = ""): HTMLElement {
    return h("div", { class: "imp-kpi " + tone, "data-total": key },
      h("b", {}, String(job?.totals[key] ?? 0)), h("span", {}, label), h("small", {}, hint));
  }

  function sheets(j: ImportJob): HTMLElement {
    const cols = ["ชีต", "แถว", "จะสร้าง", "รวมซ้ำ", "ข้าม (สาขา)", "ข้าม", "ต้องตรวจ", "ผิดพลาด"];
    return h("table", { class: "data-table" },
      h("thead", {}, h("tr", {}, ...cols.map((c) => h("th", { scope: "col" }, c)))),
      h("tbody", {}, ...j.summary.map((s) => h("tr", {},
        h("th", { scope: "row" }, s.sheet),
        ...[s.rows, s.create, s.merged, s.skipped_offsite, s.skipped, s.review, s.errors]
          .map((n) => h("td", { class: "num" }, String(n)))))));
  }

  function reviewList(items: ImportItem[]): HTMLElement {
    if (!items.length) return h("p", { class: "note" }, "ไม่มีรายการที่ต้องตรวจ");
    const all = h("input", { type: "checkbox", "aria-label": "เลือกทั้งหมด" });
    all.addEventListener("change", () => {
      for (const i of items) { if (all.checked) include.add(i.key); else include.delete(i.key); }
      armed = false;
      render();
    });
    all.checked = items.every((i) => include.has(i.key));
    return h("table", { class: "data-table review" },
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, all), ...["Serial / รายการ", "ชื่อ", "เหตุผล", "ที่มา"]
        .map((c) => h("th", { scope: "col" }, c)))),
      h("tbody", {}, ...items.map((i) => {
        const cb = h("input", { type: "checkbox", "aria-label": `นำเข้า ${i.name}` });
        cb.checked = include.has(i.key);
        cb.addEventListener("change", () => {
          if (cb.checked) include.add(i.key); else include.delete(i.key);
          armed = false;
          render();
        });
        return h("tr", { "data-key": i.key }, h("td", {}, cb), h("td", { class: "mono" }, i.key), h("td", {}, i.name),
          h("td", {}, i.review.join(" · ")), h("td", { class: "note" }, src(i)));
      })));
  }

  function more(cls: string, title: string, n: number, content: () => Node): HTMLElement {
    const d = h("details", { class: "more " + cls }, h("summary", {}, `${title} (${n})`));
    d.addEventListener("toggle", () => { if (d.open && d.children.length === 1) d.append(content()); }, { once: false });
    if (cls === "exists" || cls === "conflicts") d.append(content()); // small enough to build up front
    return d;
  }

  function rows(head: string[], data: (string | number)[][]): HTMLElement {
    return h("table", { class: "data-table" },
      h("thead", {}, h("tr", {}, ...head.map((c) => h("th", { scope: "col" }, c)))),
      h("tbody", {}, ...data.map((r) => h("tr", {}, ...r.map((c) => h("td", {}, String(c)))))));
  }

  function commitBar(j: ImportJob): Node {
    if (j.status === "committed" && j.result) {
      const r = j.result;
      return h("div", { class: "import-result card", role: "status" },
        h("b", {}, `นำเข้าแล้ว ${r.created} รายการ`),
        h("p", {}, `ข้าม: มีในระบบแล้ว ${r.skipped_existing} · ไม่ได้เลือก ${r.skipped_review}`),
        h("p", { class: "note" }, `สำรองฐานข้อมูลก่อนนำเข้าไว้ที่ var/backups/${r.backup} · ${dateTime(j.committed_at)}`));
    }
    if (isDemoJob(j)) {
      return h("div", { class: "row acts" },
        button({ label: "ไฟล์ตัวอย่าง — นำเข้าจริงไม่ได้", icon: "lock", id: "import-commit", disabled: true }),
        h("span", { class: "note" }, "ลบแถวที่ Serial ขึ้นต้นด้วย DEMO- แล้วใส่ข้อมูลจริง จึงจะนำเข้าได้"));
    }
    const n = (j.totals["create"] ?? 0) + include.size;
    const go = button({ label: armed ? `ยืนยัน — สำรองฐานข้อมูลแล้วนำเข้า ${n} รายการ` : `นำเข้า ${n} รายการ`,
      icon: "check", variant: armed ? "danger" : "primary", id: "import-commit", disabled: n === 0,
      onClick: () => {
        if (!armed) { armed = true; render(); return; }
        go.setLoading(true);
        say(null);
        importsApi.commit(j.id, [...include]).then((done) => { job = done; armed = false; render(); })
          .catch((e: unknown) => { armed = false; say(errText(e)); render(); });
      } });
    return h("div", { class: "row acts" }, go,
      armed ? h("span", { class: "note" }, "ระบบจะสำรองฐานข้อมูลก่อน แล้วบันทึกทั้งหมดในครั้งเดียว — ถ้าล้มจะไม่มีอะไรถูกบันทึก") : null);
  }

  function render(): void {
    const j = job;
    if (!j) return;
    const review = j.items.filter((i) => i.action === "review");
    const exists = j.items.filter((i) => i.action === "exists" && i.diffs.length);
    const store = j.items.filter((i) => i.store && i.action !== "exists").length;
    const followups = j.items.filter((i) => i.followups.length);
    steps.set(j.status === "committed" ? 5 : armed ? 4 : 3);
    paintStart();
    const demo = isDemoJob(j) && j.status === "dry_run";
    const parts: (Node | null)[] = [
      h("p", { class: "note" }, `${j.filename} · ${(j.size_bytes / 1024).toFixed(0)} KB · ตรวจเมื่อ ${dateTime(j.created_at)}`),
      demo ? h("div", { class: "imp-demo", role: "note" }, h("span", { class: "imp-tip-ic" }, icon("info", { size: 16 })),
        h("div", {}, h("b", {}, "นี่คือผลตรวจของไฟล์ตัวอย่าง"),
          h("p", {}, "เทียบตัวเลขด้านล่างกับคอลัมน์ “ผลที่คาดไว้” ในไฟล์ได้เลย — ระบบไม่ให้นำเข้าจริง จึงไม่มีข้อมูลตัวอย่างหลุดเข้าทะเบียน"))) : null,
      h("div", { class: "imp-kpis" },
        total("create", "จะสร้าง", "รายการใหม่ที่พร้อมนำเข้า", "ok"), total("review", "ต้องตรวจ", "ติ๊กเลือกก่อนนำเข้า", "warn"),
        total("exists", "มีในระบบแล้ว", "ไม่เขียนทับ"), total("skipped_offsite", "ข้าม (สาขา)", "ไม่ใช่สำนักงานใหญ่"),
        total("skipped", "ข้าม (รอซื้อ)", "สถานะ Wait for buy"), total("errors", "ผิดพลาด", "เซลล์ที่อ่านไม่ได้", "down")),
      store ? h("p", { class: "note" }, `รวมของที่ไม่ใช่อุปกรณ์ IT ${store} รายการ — จะนำเข้าเป็น "อื่น ๆ" อยู่ห้อง Store`) : null,
      h("a", { id: "import-report", class: "btn", href: importsApi.reportUrl(j.id), download: "" }, icon("table"), "ดาวน์โหลดรายงาน (.xlsx)"),
      h("h3", {}, "สรุปต่อชีต"), sheets(j),
      j.status === "dry_run" ? h("h3", {}, `ต้องตรวจ — เลือกรายการที่จะนำเข้าด้วย (${review.length})`) : null,
      j.status === "dry_run" ? reviewList(review) : null,
      more("exists", "มีในระบบแล้ว และค่าในไฟล์ต่างจากระบบ — ระบบไม่เขียนทับ", exists.length, () =>
        rows(["Serial", "ช่อง", "ในระบบ", "ในไฟล์"], exists.flatMap((i) =>
          i.diffs.map((d) => [i.key, FIELD_TH[d.field] ?? d.field, d.system || "(ว่าง)", d.file]))) ),
      more("conflicts", "ค่าที่ขัดกันระหว่างชีต — ใช้ค่าจากชีตที่สำคัญกว่า", j.conflicts.length, () =>
        rows(["Serial", "ช่อง", "ค่าที่ใช้", "ค่าอื่น", "จากชีต", "ชีตที่ขัด"],
          j.conflicts.map((c) => [c.key, FIELD_TH[c.field] ?? c.field, c.kept, c.other, c.kept_from, c.other_from]))),
      more("followups", "ต้องทำต่อหลังนำเข้า", followups.length, () =>
        rows(["Serial", "ชื่อ", "งาน"], followups.map((i) => [i.key, i.name, i.followups.join(" · ")]))),
      more("issues", "ปัญหาในไฟล์", j.issues.length, () =>
        rows(["ชีต", "แถว", "ช่อง", "ค่า", "เหตุผล"], j.issues.map((x) => [x.sheet, x.row, x.field, x.value, x.reason]))),
      commitBar(j)];
    body.replaceChildren(...parts.filter((x): x is Node => x !== null));
  }

  const close = iconButton({ icon: "x", label: "ปิดหน้านำเข้าข้อมูล", onClick: () => o.onClose() });
  const el = h("section", { class: "page import-page", "aria-labelledby": "import-title" },
    h("header", { class: "page-head" }, h("span", { class: "page-icon" }, icon("upload", { size: 20 })),
      h("div", { class: "rp-title" }, h("h2", { id: "import-title", tabindex: "-1" }, "นำเข้าข้อมูล"),
        h("span", {}, "ทะเบียน FM-IT-01-01 → อุปกรณ์ในระบบ")), h("span", { class: "sp" }), close),
    fileIn, hero, h("div", { class: "imp-bar" }, steps.el, helpBtn), msg, body, start);
  paintStart();
  return { el };
}
