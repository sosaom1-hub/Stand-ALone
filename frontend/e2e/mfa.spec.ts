import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { type Page, expect, test } from "./test";
import { login, prepare, totp } from "./helpers";

/**
 * SPEC §19.10: 2FA from start to end with a real authenticator's arithmetic. An IT Operator turns 2FA on from the
 * account menu (2FA is not required on the e2e server), signs out, signs in with a code and "remember this
 * browser", is let in on that browser with the password only, uses a backup code on another browser; Admin resets
 * it and the password alone works again. Runs in the server-room project (after the others) with its own account,
 * so the users page picture and the other specs' sign-ins stay as they are.
 */
const USER = { user: "mfa1", password: "Mfa-E2E-Only-Pass-7" }; // backend/tests/e2e_mfa.py, test database only

test.beforeAll(() => {
  execFileSync("uv", ["run", "python", "-m", "tests.e2e_mfa", "user"],
    { cwd: join(process.cwd(), "..", "backend"), encoding: "utf8", stdio: "pipe" });
});

async function signOut(page: Page): Promise<void> {
  await page.locator("#user-menu-btn").click();
  await page.locator("#logout").click();
  await expect(page.locator("input[name=username]")).toBeVisible();
}

async function passwordOnly(page: Page): Promise<void> {
  await page.locator("input[name=username]").fill(USER.user);
  await page.locator("input[name=password]").fill(USER.password);
  await page.locator("form#login button[type=submit]").click();
}

test("2FA: turn on, sign in with a code, a remembered browser, a backup code, Admin reset", async ({ page, browser }) => {
  await prepare(page);
  await login(page, "/floors/1", USER); // 2FA off: the password is enough

  // turn it on from the account menu: QR + key, a code from the "app", the backup codes
  await page.locator("#user-menu-btn").click();
  await page.locator("#account-security").click();
  const dlg = page.locator("dialog.sec-dlg");
  await expect(dlg).toContainText("ยังไม่เปิดใช้ยืนยัน 2 ขั้น");
  await dlg.locator("[data-act=turn-on]").click();
  await expect(dlg.locator(".mfa-qr svg")).toBeVisible();
  const secret = (await dlg.locator("[data-key]").textContent() ?? "").replace(/\s/g, "");
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  // the whole QR is drawn in its box, scaled — not cut to one corner (a fixed-size SVG without a viewBox was)
  const fit = await dlg.locator(".mfa-qr svg").evaluate((svg: SVGSVGElement) => {
    const box = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal, inner = svg.parentElement as HTMLElement;
    const cs = getComputedStyle(inner), side = inner.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    return { vb: vb.width > 0 && vb.height > 0, w: Math.round(box.width) === Math.round(side), square: Math.round(box.height) === Math.round(box.width) };
  });
  expect(fit).toEqual({ vb: true, w: true, square: true });
  await dlg.locator("input[name=code]").fill(await totp(secret)); // sends itself at six digits
  const codes = dlg.locator("[data-backup-codes] li");
  await expect(codes).toHaveCount(10);
  const backup = (await codes.first().textContent()) ?? "";
  await dlg.locator("input[name=kept]").check();
  await dlg.locator("[data-act=enter]").click();
  await expect(dlg).toContainText("เปิดใช้ยืนยัน 2 ขั้นแล้ว");
  await dlg.locator(".sec-head button").click();

  // sign in again: the password is not enough any more; a code and "remember this browser"
  await signOut(page);
  await passwordOnly(page);
  await expect(page.locator("form#mfa")).toBeVisible();
  await page.locator("#mfa-remember").check();
  await page.locator("form#mfa input[name=code]").fill(await totp(secret, 1)); // the next step: the last one is used
  await expect(page.locator(".asset-list [data-id]").first()).toBeVisible({ timeout: 15_000 });

  // the same browser: remembered for 30 days
  await signOut(page);
  await passwordOnly(page);
  await expect(page.locator(".asset-list [data-id]").first()).toBeVisible({ timeout: 15_000 });

  // another browser: a backup code instead of the phone
  const other = await browser.newContext();
  const p2 = await other.newPage();
  await prepare(p2);
  await p2.goto("/floors/1");
  await passwordOnly(p2);
  await p2.locator("[data-act=use-backup]").click();
  await p2.locator("form#mfa input[name=backup_code]").fill(backup);
  await p2.locator("form#mfa button[type=submit]").click();
  await expect(p2.locator(".asset-list [data-id]").first()).toBeVisible({ timeout: 15_000 });
  await other.close();

  // Admin resets it (lost phone): the person is signed out and the password alone works again (not required here)
  const adminCtx = await browser.newContext();
  const admin = await adminCtx.newPage();
  await prepare(admin);
  await login(admin);
  await admin.goto("/users");
  const row = admin.locator('tr[data-username="mfa1"]');
  await expect(row.locator("[data-mfa]")).toHaveText("ตั้งแล้ว · รหัสสำรองเหลือ 9");
  await row.locator('[data-act="reset-mfa"]').click();
  await row.locator('[data-act="reset-mfa"]').click();
  await expect(admin.locator("p.done[role=status]")).toContainText("รีเซ็ต 2FA ของ ทดสอบ 2FA แล้ว");
  await expect(admin.locator('tr[data-username="mfa1"] [data-mfa]')).toHaveText("ยังไม่ตั้ง");
  await adminCtx.close();

  const fresh = await browser.newContext();
  const p3 = await fresh.newPage();
  await prepare(p3);
  await login(p3, "/floors/1", USER);
  await fresh.close();
});
