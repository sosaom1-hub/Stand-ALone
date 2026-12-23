import { expect, test } from "./test";
import { login, prepare } from "./helpers";

/** SPEC §16.11 ก + §16.18: see a change before → after, revert it, and find it on the history page. */
test("revert a change from the drawer's history, then find it on the history page", async ({ page }) => {
  await prepare(page);
  await login(page);
  const csrf = (await (await page.request.get("/api/v1/auth/me")).json() as { csrf_token: string }).csrf_token;
  const first = page.locator(".asset-list [data-id]").first();
  const id = await first.getAttribute("data-id");
  expect(id).toBeTruthy();
  const url = `/api/v1/assets/${id ?? ""}`;
  const before = await (await page.request.get(url)).json() as { version: number; notes: string | null };
  const note = `ทดสอบประวัติ ${Date.now()}`;
  const r = await page.request.patch(url, { headers: { "X-CSRF-Token": csrf }, data: { version: before.version, notes: note } });
  expect(r.status()).toBe(200);

  await first.click();
  await page.locator('.drawer [data-tab="history"]').click();
  const row = page.locator(".drawer .rev", { hasText: note }).first();
  await expect(row.locator(".after")).toHaveText(note);
  const revert = row.locator("[data-act=revert]");
  await revert.click();
  await expect(revert).toContainText("ยืนยันย้อนกลับ");
  await revert.click();
  await expect(page.locator(".drawer .rev.act-revert").first()).toBeVisible(); // the tab reloads with the revert on top
  expect((await (await page.request.get(url)).json() as { notes: string | null }).notes).toBe(before.notes);

  await page.locator("#side-rail .rail-fold").click(); // nav B: the ระบบ group starts folded
  await page.locator("#history-btn").click();
  await expect(page).toHaveURL(/\/history$/);
  const hist = page.locator(".history-page");
  await hist.locator("select[name=entity]").selectOption("asset");
  const top = hist.locator(".rev").first();
  await expect(top).toHaveClass(/act-revert/);
  await expect(top).toContainText("ย้อนรายการ #");
  await expect(hist.locator(".rev", { hasText: "ย้อนแล้ว" }).first()).toBeVisible();
});
