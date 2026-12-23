import { afterEach, describe, expect, it, vi } from "vitest";
import type { User } from "../src/api/auth";
import { createUsersPage } from "../src/pages/users";
import { PERMS, flush, server } from "./helpers";

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

const me: User = { id: "u-admin", username: "boss", display_name: "หัวหน้า", email: null, role: "admin", is_active: true,
  must_change_password: false, last_login_at: null, permissions: PERMS["admin"]! };
const row = (o: Record<string, unknown>) => ({ id: "u1", username: "somsri", display_name: "สมศรี <b>", email: null,
  role: "it_support", is_active: true, must_change_password: false, locked: false, last_login_at: null,
  last_seen_at: null, presence: null, created_at: "2026-11-10T02:00:00Z", ...o });
const LIST = [row({ id: "u-admin", username: "boss", display_name: "หัวหน้า", role: "admin", last_seen_at: new Date().toISOString(), presence: "active" }),
  row({ presence: "idle" }), row({ id: "u2", username: "locked1", display_name: "ล็อก", role: "it_operator", locked: true })];

async function mount(routes: Parameters<typeof server>[0] = []) {
  const calls = server([["GET", "/users", 200, LIST], ...routes]);
  const page = createUsersPage({ me, onClose: vi.fn() });
  document.body.append(page.el);
  await page.refresh();
  await flush();
  return { page, calls, el: page.el };
}
const rowOf = (el: HTMLElement, username: string) => el.querySelector<HTMLElement>(`tr[data-username="${username}"]`)!;

describe("users page", () => {
  it("lists people with role, state and who is online; names are text", async () => {
    const { el } = await mount();
    expect(el.querySelector("h2")?.textContent).toBe("ผู้ใช้และสิทธิ์"); // UX.29: the menu's name
    expect(el.querySelectorAll("tbody tr").length).toBe(3);
    expect(rowOf(el, "somsri").textContent).toContain("สมศรี <b>");
    const name = rowOf(el, "somsri").querySelector("td b")!;
    expect(name.textContent).toBe("สมศรี <b>"); // the user's "<b>" stays text
    expect(name.children.length).toBe(0);
    expect(rowOf(el, "boss").textContent).toContain("ออนไลน์");
    expect(rowOf(el, "somsri").textContent).toContain("ว่าง"); // seen 5–30 min ago, per the server
    expect(rowOf(el, "locked1").textContent).toContain("ถูกล็อก");
    expect(rowOf(el, "locked1").textContent).not.toMatch(/ออนไลน์|ว่าง/);
  });

  it("can't change your own role or switch yourself off", async () => {
    const { el } = await mount();
    const mine = rowOf(el, "boss");
    expect(mine.querySelector("select")).toBeNull();
    expect(mine.querySelector("[data-act=active]")).toBeNull();
    expect(rowOf(el, "somsri").querySelector("select")).not.toBeNull();
  });

  it("changes a role in place and shows the server's refusal", async () => {
    const { el, calls } = await mount([
      ["PATCH", "/users/u1", 200, row({ role: "it_system" })],
      ["PATCH", "/users/u2", 409, { error: { code: "LAST_ADMIN", message: "ต้องมีผู้ดูแลระบบ (Admin) ที่ใช้งานได้อย่างน้อย 1 คน" } }],
    ]);
    const sel = rowOf(el, "somsri").querySelector("select")!;
    sel.value = "it_system";
    sel.dispatchEvent(new Event("change"));
    await flush();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ role: "it_system" });
    const sel2 = rowOf(el, "locked1").querySelector("select")!;
    sel2.value = "admin";
    sel2.dispatchEvent(new Event("change"));
    await flush();
    expect(el.querySelector("[role=alert]")?.textContent).toContain("อย่างน้อย 1 คน");
  });

  it("creates a user and shows the temporary password once", async () => {
    const { el, calls } = await mount([["POST", "/users", 201, { user: row({ id: "u9", username: "new1" }), temporary_password: "Tmp-abc123XYZ" }]]);
    el.querySelector<HTMLButtonElement>("#user-add")!.click();
    const form = el.querySelector<HTMLFormElement>("form")!;
    (form.querySelector("[name=username]") as HTMLInputElement).value = "New1";
    (form.querySelector("[name=display_name]") as HTMLInputElement).value = "คนใหม่";
    (form.querySelector("[name=role]") as HTMLSelectElement).value = "it_operator";
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush(5);
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ username: "New1", display_name: "คนใหม่", role: "it_operator" });
    const secret = el.querySelector(".temp-pass");
    expect(secret?.textContent).toContain("Tmp-abc123XYZ");
    expect(secret?.textContent).toContain("แสดงครั้งเดียว");
  });

  it("unlocks, and resets a password after a second click to confirm", async () => {
    const { el, calls } = await mount([["POST", "/users/u2/unlock", 200, row({ id: "u2", username: "locked1", locked: false })],
      ["POST", "/users/u1/reset-password", 200, { temporary_password: "Reset-999zzz" }]]);
    rowOf(el, "locked1").querySelector<HTMLButtonElement>("[data-act=unlock]")!.click();
    await flush();
    expect(calls.some((c) => c.method === "POST" && c.path === "/users/u2/unlock")).toBe(true);
    const reset = rowOf(el, "somsri").querySelector<HTMLButtonElement>("[data-act=reset]")!;
    reset.click();
    expect(calls.some((c) => c.path === "/users/u1/reset-password")).toBe(false); // first click only asks
    expect(reset.textContent).toContain("ยืนยัน");
    reset.click();
    await flush();
    expect(el.querySelector(".temp-pass")?.textContent).toContain("Reset-999zzz");
  });
});

describe("2FA on the users page (SPEC §19.3)", () => {
  const withMfa = [row({ mfa_enabled: true, backup_codes_left: 7 }), row({ id: "u2", username: "nomfa", display_name: "ยังไม่ตั้ง", mfa_enabled: false, backup_codes_left: 0 })];

  it("shows who has 2FA and how many backup codes are left", async () => {
    server([["GET", "/users", 200, withMfa]]);
    const page = createUsersPage({ me, onClose: vi.fn() });
    document.body.append(page.el);
    await page.refresh();
    await flush();
    expect(page.el.querySelector("thead")?.textContent).toContain("2FA");
    expect(rowOf(page.el, "somsri").querySelector("[data-mfa]")?.textContent).toBe("ตั้งแล้ว · รหัสสำรองเหลือ 7");
    expect(rowOf(page.el, "nomfa").querySelector("[data-mfa]")?.textContent).toBe("ยังไม่ตั้ง");
    expect(rowOf(page.el, "nomfa").querySelector('[data-act="reset-mfa"]')).toBeNull(); // nothing to reset
  });

  it("resets someone's 2FA on a second click", async () => {
    const calls = server([["GET", "/users", 200, withMfa], ["POST", "/users/u1/reset-mfa", 200, { ...withMfa[0], mfa_enabled: false }]]);
    const page = createUsersPage({ me, onClose: vi.fn() });
    document.body.append(page.el);
    await page.refresh();
    await flush();
    const b = rowOf(page.el, "somsri").querySelector<HTMLButtonElement>('[data-act="reset-mfa"]')!;
    b.click();
    expect(calls.some((c) => c.method === "POST")).toBe(false); // first click only arms it
    expect(b.textContent).toContain("ยืนยันรีเซ็ต 2FA?");
    b.click();
    await flush(4);
    expect(calls.some((c) => c.method === "POST" && c.path === "/users/u1/reset-mfa")).toBe(true);
    expect(page.el.querySelector("[role=status].done")?.textContent).toContain("สมศรี <b>");
  });

  it("switches someone to the company (Microsoft) sign-in and back (SPEC §46)", async () => {
    const { el, calls } = await mount([["PATCH", "/users/u1", 200, row({ auth_source: "ad" })]]);
    expect(rowOf(el, "boss").querySelector("[data-act=auth-source]")).toBeNull(); // never your own
    const b = rowOf(el, "somsri").querySelector<HTMLButtonElement>("[data-act=auth-source]")!;
    expect(b.textContent).toContain("บัญชีบริษัท");
    b.click();
    await flush();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ auth_source: "ad" });
    expect(rowOf(el, "somsri").textContent).toContain("บัญชีบริษัท");
  });
});

describe("sites a user works on (SPEC §49)", () => {
  const SITES = [{ id: "hq", name: "สำนักงานใหญ่", status: "active" }, { id: "b", name: "ไซต์บี", status: "active" },
    { id: "c", name: "ไซต์ปิด", status: "closed" }];
  it("IT Support / Operator rows say their sites (none = every site) and Admin picks them; Admin / IT System have none", async () => {
    const { el, calls } = await mount([["GET", "/sites", 200, SITES], ["PATCH", "/users/u1", 200, row({ site_ids: ["b"] })]]);
    expect(rowOf(el, "boss").querySelector("[data-act=sites]")).toBeNull();
    const pick = rowOf(el, "somsri").querySelector<HTMLButtonElement>("[data-act=sites]")!;
    expect(pick.textContent).toContain("ทุกไซต์");
    pick.click();
    const dlg = document.querySelector<HTMLDialogElement>("dialog[data-dialog=user-sites]")!;
    expect([...dlg.querySelectorAll("label")].map((l) => l.textContent)).toEqual(["สำนักงานใหญ่", "ไซต์บี"]);
    dlg.querySelector<HTMLInputElement>('input[value="b"]')!.checked = true;
    dlg.querySelector<HTMLButtonElement>("[data-act=save-sites]")!.click();
    await flush(4);
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ site_ids: ["b"] });
  });
});
