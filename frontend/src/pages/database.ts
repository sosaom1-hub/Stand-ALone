/**
 * Admin → "ฐานข้อมูล": the database check, the backups and BCP (§53.4).
 * Only Admin reaches this page (db.admin; the API refuses everyone else). "ตรวจ" verifies a backup and
 * "กู้คืน" restores the whole database from one (typed name + password), each in its own process on the
 * server (P6.12c); the steps show here as they run. Every status is a word and an icon as
 * well as a colour.
 */
import { errText } from "../api/client";
import { type Backup, type CheckStatus, type DbCheck, type DbJob, type JobStep, adminDbApi } from "../api/admin-db";
import { h } from "../lib/dom";
import { dateTime } from "../lib/format";
import { type IconName, button, icon, iconButton, skeleton } from "../ui/kit";

const KIND: Record<string, string> = { manual: "กดเอง", nightly: "อัตโนมัติ", "pre-import": "ก่อนนำเข้า", "pre-restore": "ก่อนกู้คืน" };
const STATUS: Record<CheckStatus, { text: string; icon: IconName }> = {
  ok: { text: "ผ่าน", icon: "check" }, warn: { text: "เตือน", icon: "alert" }, fail: { text: "ไม่ผ่าน", icon: "x" },
};
const STEP: Record<JobStep["status"], { text: string; icon: IconName }> = {
  running: { text: "กำลังทำ", icon: "history" }, ok: { text: "ผ่าน", icon: "check" }, warn: { text: "เตือน", icon: "alert" },
  fail: { text: "ไม่ผ่าน", icon: "x" },
};
const SUMMARY: Record<CheckStatus, string> = { ok: "ทุกข้อผ่าน", warn: "มีข้อควรดู", fail: "มีข้อที่ไม่ผ่าน — ควรแก้ก่อนใช้งานต่อ" };

export function sizeText(n: number): string {
  if (n < 1024) return `${n} B`;
  const kb = n / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function createDatabasePage(o: { onClose: () => void; pollMs?: number }):
  { el: HTMLElement; refresh(): Promise<void> } {
  const pollMs = o.pollMs ?? 1000;
  // ---- check
  const checkList = h("ul", { class: "db-check" }, skeleton(3));
  const checkSummary = h("p", { class: "db-summary", "data-check-summary": "", role: "status" });
  const checkErr = h("p", { class: "err", role: "alert", hidden: true });
  const checkBtn = button({ label: "ตรวจอีกครั้ง", icon: "rotate", size: "sm", variant: "secondary", onClick: () => void runCheck() });

  function paintCheck(r: DbCheck): void {
    checkSummary.replaceChildren(h("span", { class: "db-st " + r.status }, icon(STATUS[r.status].icon, { size: 16 }), STATUS[r.status].text),
      ` ${SUMMARY[r.status]} · ตรวจเมื่อ ${dateTime(r.checked_at)}`);
    checkList.replaceChildren(...r.items.map((i) => h("li", { "data-check": i.key, "data-status": i.status },
      h("span", { class: "db-st " + i.status }, icon(STATUS[i.status].icon, { size: 16 }), STATUS[i.status].text),
      h("span", { class: "db-label" }, i.label),
      h("small", { class: "db-detail" }, i.detail))));
  }
  async function runCheck(): Promise<void> {
    checkErr.hidden = true;
    checkBtn.setLoading(true);
    try { paintCheck(await adminDbApi.check()); } catch (e) {
      checkErr.textContent = errText(e, "ตรวจฐานข้อมูลไม่ได้");
      checkErr.hidden = false;
    } finally { checkBtn.setLoading(false); }
  }

  // ---- backups
  const where = h("p", { class: "note" });
  const tableHost = h("div", { class: "db-backups" }, skeleton(3));
  const backupMsg = h("p", { class: "note", "data-backup-msg": "", role: "status" });
  const backupErr = h("p", { class: "err", "data-backup-err": "", role: "alert", hidden: true });
  const now = button({ label: "Backup ตอนนี้", icon: "database", size: "sm", variant: "primary", id: "backup-now", onClick: () => void backupNow() });

  function starBtn(b: Backup): HTMLButtonElement {
    const s = h("button", { type: "button", class: "db-star", "data-star": "", "aria-pressed": String(b.starred),
      "aria-label": b.starred ? `เลิกติดดาว ${b.id}` : `ติดดาว ${b.id} (เก็บไว้เกิน 30 วัน)`, title: b.starred ? "ติดดาว — เก็บไว้" : "ติดดาวเพื่อเก็บไว้" },
      icon("star", { size: 16 }));
    s.addEventListener("click", () => {
      s.disabled = true;
      adminDbApi.star(b.id, !b.starred).then((nb) => { s.replaceWith(starBtn(nb)); })
        .catch((e: unknown) => { backupErr.textContent = errText(e, "ติดดาวไม่ได้"); backupErr.hidden = false; s.disabled = false; });
    });
    return s;
  }
  function paintBackups(items: Backup[]): void {
    if (!items.length) {
      tableHost.replaceChildren(h("p", { class: "note" }, "ยังไม่มี backup — กด \"Backup ตอนนี้\""));
      return;
    }
    tableHost.replaceChildren(h("table", { class: "db-table" },
      h("thead", {}, h("tr", {}, ...["", "เมื่อ", "ชนิด", "ผู้สั่ง", "ขนาด", "อุปกรณ์", "รุ่นโครงสร้าง", ""].map((t) => h("th", { scope: "col" }, t)))),
      h("tbody", {}, ...items.map((b) => h("tr", { "data-backup": b.id },
        h("td", { class: "db-star-cell" }, starBtn(b)),
        h("td", { class: "num" }, h("b", {}, dateTime(b.created_at)), h("small", { title: "sha256 " + b.sha256 }, b.id)),
        h("td", {}, KIND[b.kind] ?? b.kind),
        h("td", {}, b.by ?? "ระบบ"),
        h("td", { class: "num" }, sizeText(b.size)),
        h("td", { class: "num" }, (b.row_counts["assets"] ?? 0).toLocaleString("th-TH")),
        h("td", { class: "num" }, b.alembic_revision ?? "-"),
        h("td", { class: "db-acts" }, verifyBtn(b), restoreBtn(b)))))));
  }

  // ---- restore (P6.12c): the whole database from one backup — said plainly, typed name + password
  const restoreHost = h("div", { class: "db-restore-host" });
  function restoreBtn(b: Backup): HTMLElement {
    const r = button({ label: "กู้คืน", icon: "history", size: "sm", variant: "ghost", title: "กู้คืนฐานข้อมูลทั้งหมดจาก backup นี้",
      onClick: () => openRestore(b) });
    r.dataset["restore"] = "";
    return r;
  }
  function openRestore(b: Backup): void {
    const err = h("p", { class: "err", role: "alert" });
    const name = h("input", { name: "confirm", autocomplete: "off", spellcheck: "false", "aria-label": "พิมพ์ชื่อ backup เพื่อยืนยัน",
      placeholder: b.id });
    const pw = h("input", { name: "password", type: "password", autocomplete: "current-password", "aria-label": "รหัสผ่านของคุณ" });
    const go = h("button", { type: "submit", class: "k-btn", "data-variant": "danger", disabled: true }, icon("history"), "กู้คืนฐานข้อมูล");
    const cancel = h("button", { type: "button", class: "k-btn", "data-variant": "ghost" }, "ยกเลิก");
    cancel.addEventListener("click", () => restoreHost.replaceChildren());
    name.addEventListener("input", () => { go.disabled = name.value.trim() !== b.id; });
    const form = h("form", { id: "restore-form", class: "db-restore", "aria-labelledby": "restore-title" },
      h("h4", { id: "restore-title" }, "กู้คืนฐานข้อมูลทั้งหมดจาก backup นี้"),
      h("p", {}, "ข้อมูลทั้งระบบจะกลับไปเป็นเหมือนตอน ", h("b", {}, dateTime(b.created_at)),
        " — สิ่งที่แก้หลังจากนั้นจะไม่อยู่ในระบบที่ใช้งาน (แต่ยังเก็บไว้):"),
      h("ol", {},
        h("li", {}, "ระบบจะ backup สถานะปัจจุบันก่อน — ย้อนการกู้คืนได้"),
        h("li", {}, "กู้ลงฐานข้อมูลใหม่และตรวจจนครบ ถ้าไม่ผ่าน ฐานข้อมูลเดิมไม่ถูกแตะต้อง"),
        h("li", {}, "ระหว่างสลับ (ไม่กี่วินาที) ทุกคนแก้ไขไม่ได้ และตัวตรวจ monitoring หยุดพัก"),
        h("li", {}, "ฐานข้อมูลเดิมเก็บไว้ 7 วัน · ทุกคนต้องเข้าสู่ระบบใหม่")),
      h("label", { class: "fld" }, h("span", {}, "พิมพ์ชื่อ backup ", h("code", {}, b.id), " เพื่อยืนยัน"), name),
      h("label", { class: "fld" }, "รหัสผ่านของคุณอีกครั้ง", pw),
      err, h("div", { class: "row" }, go, cancel));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (name.value.trim() !== b.id) return;
      if (!pw.value) { err.textContent = "ใส่รหัสผ่านของคุณ"; return; }
      go.disabled = true;
      err.textContent = "";
      adminDbApi.restore(b.id, name.value.trim(), pw.value).then((j) => {
        restoreHost.replaceChildren();
        follow(j);
      }).catch((x: unknown) => {
        err.textContent = errText(x, "เริ่มกู้คืนไม่ได้");
        go.disabled = false;
      });
    });
    restoreHost.replaceChildren(form);
    name.focus();
  }

  // ---- verify (P6.12c): runs on the server in its own process; the panel follows it step by step
  const jobPanel = h("div", { class: "db-job", "data-job": "", "aria-live": "polite", hidden: true });
  let following = 0;
  function verifyBtn(b: Backup): HTMLElement {
    const v = button({ label: "ตรวจ", icon: "check", size: "sm", variant: "secondary",
      title: "ตรวจว่า backup นี้กู้คืนได้จริง: ไฟล์ไม่ถูกแก้ · กู้ลงฐานข้อมูลชั่วคราว · จำนวนแถวตรง · แล้วลบทิ้ง", onClick: () => {
        backupErr.hidden = true;
        v.setLoading(true);
        adminDbApi.verify(b.id).then((j) => follow(j)).catch((e: unknown) => {
          backupErr.textContent = errText(e, "เริ่มตรวจ backup ไม่ได้");
          backupErr.hidden = false;
        }).finally(() => v.setLoading(false));
      } });
    v.dataset["verify"] = "";
    return v;
  }
  function paintJob(j: DbJob): void {
    const what = j.kind === "verify" ? "ตรวจ backup" : "กู้คืน";
    const head = j.state === "ok" || j.state === "failed"
      ? j.message || (j.state === "ok" ? `${what}สำเร็จ` : `${what}ไม่สำเร็จ`)
      : `กำลัง${what} ${j.backup_id}…`;
    jobPanel.hidden = false;
    jobPanel.setAttribute("data-state", j.state);
    const relogin = j.kind === "restore" && j.state === "ok"
      ? h("a", { class: "k-btn", "data-variant": "primary", href: "/" }, "เข้าสู่ระบบใหม่") : null; // sessions came back with the data
    jobPanel.replaceChildren(
      h("p", { class: "db-job-head" }, icon(j.state === "ok" ? "check" : j.state === "failed" ? "x" : "history", { size: 16 }), head),
      h("ol", { class: "db-steps" }, ...j.steps.map((s) => h("li", { "data-step": s.key, "data-status": s.status },
        icon(STEP[s.status].icon, { size: 14 }), h("b", {}, s.label), h("span", { class: "st" }, STEP[s.status].text),
        s.detail ? h("small", {}, s.detail) : null))), relogin ?? "");
  }
  function follow(j: DbJob): void {
    const mine = ++following;
    paintJob(j);
    const tick = (): void => {
      if (mine !== following) return; // a newer job took over the panel
      adminDbApi.job(j.id).then((now) => {
        if (mine !== following) return;
        paintJob(now);
        if (now.state === "queued" || now.state === "running") window.setTimeout(tick, pollMs);
      }).catch(() => window.setTimeout(tick, Math.max(pollMs, 1000) * 3));
    };
    window.setTimeout(tick, pollMs);
  }
  async function loadBackups(): Promise<void> {
    try {
      const r = await adminDbApi.backups();
      where.textContent = `เก็บที่ ${r.folder} · เก็บ ${r.keep_days} วัน (ติดดาว = เก็บไว้ไม่ลบ) · backup อัตโนมัติทุกคืน 01:00 เมื่อติดตั้ง launchd`;
      paintBackups(r.items);
    } catch (e) {
      backupErr.textContent = errText(e, "โหลดรายการ backup ไม่ได้");
      backupErr.hidden = false;
    }
  }
  async function backupNow(): Promise<void> {
    backupErr.hidden = true;
    backupMsg.textContent = "";
    now.setLoading(true);
    try {
      const b = await adminDbApi.backupNow();
      backupMsg.textContent = `Backup ${b.id} แล้ว (${sizeText(b.size)})`;
      await loadBackups();
    } catch (e) {
      backupErr.textContent = errText(e, "สำรองฐานข้อมูลไม่สำเร็จ");
      backupErr.hidden = false;
    } finally { now.setLoading(false); }
  }

  const close = iconButton({ icon: "x", label: "ปิดหน้าฐานข้อมูล", onClick: () => o.onClose() });
  const dbPanel = h("div", { id: "db-panel-db" },
    h("section", { class: "db-sec", "aria-labelledby": "db-check-title" },
      h("div", { class: "db-sec-head" }, h("h3", { id: "db-check-title" }, "ตรวจฐานข้อมูล"), checkBtn),
      checkSummary, checkErr, checkList),
    h("section", { class: "db-sec", "aria-labelledby": "db-backups-title" },
      h("div", { class: "db-sec-head" }, h("h3", { id: "db-backups-title" }, "Backup"), now),
      where, backupMsg, backupErr, restoreHost, jobPanel, tableHost));

  const el = h("section", { class: "page db-page", "aria-labelledby": "db-title" },
    h("header", { class: "page-head" }, h("span", { class: "page-icon" }, icon("database", { size: 20 })),
      h("h2", { id: "db-title", tabindex: "-1" }, "ฐานข้อมูล"), h("span", { class: "sp" }), close),
    dbPanel);

  return { el, refresh: async () => { await Promise.all([runCheck(), loadBackups()]); } };
}
