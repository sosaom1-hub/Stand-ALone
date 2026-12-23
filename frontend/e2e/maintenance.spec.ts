import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./test";
import { login, prepare } from "./helpers";

/** P6.12c: while a restore swaps the database, everyone with the app open sees why saving is refused. */
test("a restore in progress shows a banner to everyone and refuses saves; it goes when the restore ends", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "one size is enough");
  const folder = join(process.cwd(), ".e2e-uploads", "backups"); // BACKUP_DIR of the e2e server (playwright.config)
  const flag = join(folder, "MAINTENANCE.json");
  await prepare(page);
  await login(page);
  await expect(page.locator(".maint-banner:not(.maint-release)")).toBeHidden();
  mkdirSync(folder, { recursive: true });
  // the switch names a live process (a crashed restore must never leave the system read-only): this one
  writeFileSync(flag, JSON.stringify({ job: "restore-20261113-000000-abcdef", since: new Date().toISOString(), pid: process.pid }));
  try {
    await page.reload();
    const banner = page.locator(".maint-banner:not(.maint-release)");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("กำลังกู้คืนฐานข้อมูล");
    const csrf = ((await (await page.request.get("/api/v1/auth/me")).json()) as { csrf_token: string }).csrf_token;
    const r = await page.request.post("/api/v1/assets", { headers: { "X-CSRF-Token": csrf }, data: { name: "x", type_code: "pc" } });
    expect(r.status()).toBe(503);
  } finally {
    rmSync(flag, { force: true });
  }
  await page.reload();
  await expect(page.locator(".asset-list [data-id]").first()).toBeVisible();
  await expect(page.locator(".maint-banner:not(.maint-release)")).toBeHidden();
});
