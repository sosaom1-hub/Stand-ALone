import { afterEach, describe, expect, it, vi } from "vitest";
import type { Backup, DbCheck } from "../src/api/admin-db";
import { createDatabasePage, sizeText } from "../src/pages/database";
import { type Route, flush, server } from "./helpers";

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

const bk = (id: string, o: Partial<Backup> = {}): Backup => ({ id, file: id + ".dump", kind: "manual", created_at: "2026-11-12T01:00:00Z",
  size: 1_572_864, sha256: "ab".repeat(32), alembic_revision: "0018", row_counts: { assets: 341 }, starred: false, by: "หัวหน้า", ...o });
const LIST = { items: [bk("manual-20261112-010000-aaaaaa"), bk("nightly-20261111-010000-bbbbbb", { kind: "nightly", by: null, starred: true })],
  folder: "/Users/x/itops-backups", keep_days: 30 };
const CHECK: DbCheck = { status: "warn", checked_at: "2026-11-12T02:00:00Z", items: [
  { key: "alembic", label: "โครงสร้างฐานข้อมูลเป็นรุ่นล่าสุด", status: "ok", detail: "0018" },
  { key: "orphans", label: "ไม่มีข้อมูลค้าง", status: "warn", detail: "อุปกรณ์ที่ลบแล้วแต่ยังมีตำแหน่ง 1" },
  { key: "backup", label: "มี backup ภายใน 26 ชั่วโมง", status: "ok", detail: "<b>ล่าสุด</b>" }] };

async function mount(routes: Route[] = []) {
  const calls = server([["GET", "/admin/backups", 200, LIST], ["POST", "/admin/db/check", 200, CHECK], ...routes]);
  const p = createDatabasePage({ onClose: vi.fn(), pollMs: 0 });
  document.body.append(p.el);
  await p.refresh();
  await flush();
  return { p, calls, el: p.el };
}

describe("database page", () => {
  it("sizes read like people say them", () => {
    expect(sizeText(900)).toBe("900 B");
    expect(sizeText(1_572_864)).toBe("1.5 MB");
    expect(sizeText(20_480)).toBe("20 KB");
  });

  it("runs the check on open: one line per question, words and an icon, never colour alone", async () => {
    const { el, calls } = await mount();
    expect(el.querySelector("h2")?.textContent).toBe("ฐานข้อมูล");
    expect(calls.some((c) => c.method === "POST" && c.path === "/admin/db/check")).toBe(true);
    const rows = el.querySelectorAll<HTMLElement>("[data-check]");
    expect(rows.length).toBe(3);
    expect(el.querySelector('[data-check="orphans"]')?.getAttribute("data-status")).toBe("warn");
    expect(el.querySelector('[data-check="orphans"]')?.textContent).toContain("เตือน");
    expect(el.querySelector('[data-check="alembic"]')?.textContent).toContain("ผ่าน");
    expect(el.querySelector('[data-check="orphans"] svg')).not.toBeNull();
    expect(el.querySelector("[data-check-summary]")?.textContent).toContain("มีข้อควรดู");
    expect(el.querySelector('[data-check="backup"] b')).toBeNull(); // server text stays text
  });

  it("lists backups with kind, who, size and the asset count; starred ones say so", async () => {
    const { el } = await mount();
    const rows = el.querySelectorAll<HTMLElement>("tr[data-backup]");
    expect(rows.length).toBe(2);
    expect(rows[0]?.textContent).toContain("กดเอง");
    expect(rows[0]?.textContent).toContain("หัวหน้า");
    expect(rows[0]?.textContent).toContain("1.5 MB");
    expect(rows[0]?.textContent).toContain("341");
    expect(rows[1]?.textContent).toContain("อัตโนมัติ");
    expect(rows[1]?.querySelector("[data-star]")?.getAttribute("aria-pressed")).toBe("true");
    expect(el.textContent).toContain("/Users/x/itops-backups");
    expect(el.textContent).toContain("30 วัน");
  });

  it("takes a backup now and puts it on top", async () => {
    const made = bk("manual-20261112-020000-cccccc");
    const { el, calls } = await mount([["POST", "/admin/backups", 201, made],
      ["GET", "/admin/backups", 200, { ...LIST, items: [made, ...LIST.items] }]]);
    el.querySelector<HTMLButtonElement>("#backup-now")!.click();
    await flush(6);
    expect(calls.filter((c) => c.method === "POST" && c.path === "/admin/backups").length).toBe(1);
    expect(el.querySelectorAll("tr[data-backup]").length).toBe(3);
    expect(el.querySelector("[data-backup-msg]")?.textContent).toContain("manual-20261112-020000-cccccc");
  });

  it("stars and unstars a backup", async () => {
    const { el, calls } = await mount([["POST", "/admin/backups/manual-20261112-010000-aaaaaa/star", 200,
      bk("manual-20261112-010000-aaaaaa", { starred: true })]]);
    const star = el.querySelector<HTMLButtonElement>('tr[data-backup="manual-20261112-010000-aaaaaa"] [data-star]')!;
    expect(star.getAttribute("aria-pressed")).toBe("false");
    star.click();
    await flush();
    expect(calls.at(-1)?.body).toEqual({ starred: true });
    expect(el.querySelector('tr[data-backup="manual-20261112-010000-aaaaaa"] [data-star]')?.getAttribute("aria-pressed")).toBe("true");
  });

  it("says when a backup fails", async () => {
    const { el } = await mount([["POST", "/admin/backups", 500, { error: { code: "BACKUP_FAILED", message: "สำรองฐานข้อมูลไม่สำเร็จ — ดู log ของ server" } }]]);
    el.querySelector<HTMLButtonElement>("#backup-now")!.click();
    await flush();
    expect(el.querySelector("[data-backup-err]")?.textContent).toContain("สำรองฐานข้อมูลไม่สำเร็จ");
  });
});

describe("verify a backup (P6.12c)", () => {
  const ID = "manual-20261112-010000-aaaaaa";
  const step = (key: string, label: string, status: string, detail = "") => ({ key, label, status, detail, at: "2026-11-13T05:00:00Z" });
  const job = (state: string, steps: ReturnType<typeof step>[], message = "") => ({ id: "verify-20261113-050000-cccccc", kind: "verify",
    backup_id: ID, state, created_at: "2026-11-13T05:00:00Z", finished_at: null, by: "หัวหน้า", message, steps });

  it("each backup has a ตรวจ button; the job's steps show as they run, then the verdict in words", async () => {
    const running = job("running", [step("sha256", "ไฟล์ไม่ถูกแก้ไข", "ok"), step("restore", "กู้ลงฐานข้อมูลใหม่ได้", "running")]);
    const done = job("ok", [step("sha256", "ไฟล์ไม่ถูกแก้ไข", "ok"), step("restore", "กู้ลงฐานข้อมูลใหม่ได้", "ok"),
      step("rows", "จำนวนแถวตรง", "ok", "12 ตาราง"), step("cleanup", "ลบฐานข้อมูลชั่วคราว", "ok")], "backup นี้ใช้กู้คืนได้");
    const { el, calls } = await mount([["POST", `/admin/backups/${ID}/verify`, 202, job("queued", [])],
      ["GET", "/admin/jobs/verify-20261113-050000-cccccc", 200, running]]);
    const btn = el.querySelector<HTMLButtonElement>(`[data-backup="${ID}"] [data-verify]`)!;
    expect(btn.textContent).toContain("ตรวจ");
    btn.click();
    await flush(3);
    expect(calls.some((c) => c.method === "POST" && c.path === `/admin/backups/${ID}/verify`)).toBe(true);
    const panel = el.querySelector<HTMLElement>("[data-job]")!;
    expect(panel.getAttribute("aria-live")).toBe("polite");
    expect(panel.querySelector('[data-step="restore"]')?.getAttribute("data-status")).toBe("running");
    server([["GET", "/admin/backups", 200, LIST], ["GET", "/admin/jobs/verify-20261113-050000-cccccc", 200, done]]);
    await flush(6);
    expect(panel.getAttribute("data-state")).toBe("ok");
    expect(panel.textContent).toContain("backup นี้ใช้กู้คืนได้");
    expect(panel.querySelectorAll("[data-step]").length).toBe(4);
    expect(panel.querySelector('[data-step="rows"]')?.textContent).toContain("12 ตาราง");
  });

  it("a failed verify says which step failed and why", async () => {
    const failed = job("failed", [step("sha256", "ไฟล์ไม่ถูกแก้ไข", "fail", "ไฟล์ backup ถูกแก้ไขหรือหายไป"),
      step("cleanup", "ลบฐานข้อมูลชั่วคราว", "ok")], "backup นี้ใช้กู้คืนไม่ได้");
    const { el } = await mount([["POST", `/admin/backups/${ID}/verify`, 202, job("queued", [])],
      ["GET", "/admin/jobs/verify-20261113-050000-cccccc", 200, failed]]);
    el.querySelector<HTMLButtonElement>(`[data-backup="${ID}"] [data-verify]`)!.click();
    await flush(6);
    const panel = el.querySelector<HTMLElement>("[data-job]")!;
    expect(panel.getAttribute("data-state")).toBe("failed");
    expect(panel.querySelector('[data-step="sha256"]')?.textContent).toContain("ถูกแก้ไข");
    expect(panel.querySelector('[data-step="sha256"]')?.textContent).toContain("ไม่ผ่าน"); // words, not only colour
  });
});

describe("restore the whole database (P6.12c)", () => {
  const ID = "manual-20261112-010000-aaaaaa";
  const job = (state: string, message = "") => ({ id: "restore-20261113-050000-dddddd", kind: "restore", backup_id: ID, state,
    created_at: "2026-11-13T05:00:00Z", finished_at: null, by: "หัวหน้า", message, steps: [] });

  it("says what will happen, needs the backup's name typed and the password, then follows the job", async () => {
    const { el, calls } = await mount([["POST", `/admin/backups/${ID}/restore`, 202, job("queued")],
      ["GET", "/admin/jobs/restore-20261113-050000-dddddd", 200, job("ok", "กู้คืนสำเร็จ — ทุกคนต้องเข้าสู่ระบบใหม่")]]);
    el.querySelector<HTMLButtonElement>(`[data-backup="${ID}"] [data-restore]`)!.click();
    const form = el.querySelector<HTMLFormElement>("form#restore-form")!;
    expect(form.textContent).toContain("backup สถานะปัจจุบันก่อน"); // what happens, in words
    expect(form.textContent).toContain("7 วัน");
    expect(form.textContent).toContain(ID);
    const go = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
    expect(go.disabled).toBe(true);
    const name = form.querySelector<HTMLInputElement>("input[name=confirm]")!;
    name.value = ID.slice(0, -1);
    name.dispatchEvent(new Event("input"));
    expect(go.disabled).toBe(true); // almost is not enough
    name.value = ID;
    name.dispatchEvent(new Event("input"));
    form.querySelector<HTMLInputElement>("input[name=password]")!.value = "pw";
    expect(go.disabled).toBe(false);
    form.requestSubmit();
    await flush(6);
    expect(calls.find((c) => c.method === "POST" && c.path === `/admin/backups/${ID}/restore`)?.body).toEqual({ confirm: ID, password: "pw" });
    const panel = el.querySelector<HTMLElement>("[data-job]")!;
    expect(panel.getAttribute("data-state")).toBe("ok");
    expect(panel.textContent).toContain("เข้าสู่ระบบใหม่");
    expect(panel.querySelector("a[href='/']")).not.toBeNull();
  });

  it("a wrong password is said in words and nothing starts", async () => {
    const { el } = await mount([["POST", `/admin/backups/${ID}/restore`, 403, { error: { code: "BAD_PASSWORD", message: "รหัสผ่านไม่ถูกต้อง" } }]]);
    el.querySelector<HTMLButtonElement>(`[data-backup="${ID}"] [data-restore]`)!.click();
    const form = el.querySelector<HTMLFormElement>("form#restore-form")!;
    const name = form.querySelector<HTMLInputElement>("input[name=confirm]")!;
    name.value = ID;
    name.dispatchEvent(new Event("input"));
    form.querySelector<HTMLInputElement>("input[name=password]")!.value = "nope";
    form.requestSubmit();
    await flush(3);
    expect(form.querySelector("[role=alert]")?.textContent).toContain("รหัสผ่านไม่ถูกต้อง");
    expect(el.querySelector<HTMLElement>("[data-job]")!.hidden).toBe(true);
  });
});

