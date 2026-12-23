import { expect, test } from "./test";
import { login, prepare } from "./helpers";

/** SPEC §16.11 ข: Admin checks the database, takes a backup and verifies it from the page (test DB, e2e folder). */
test("Admin runs the database check, takes a backup now and verifies it restores", async ({ page }) => {
  await prepare(page);
  await login(page);
  await page.locator("#side-rail .rail-fold").click(); // nav B: the ระบบ group starts folded
  await page.locator("#db-btn").click();
  await expect(page).toHaveURL(/\/database$/);
  const db = page.locator(".db-page");
  await expect(db.locator("[data-check]")).toHaveCount(6);
  await expect(db.locator('[data-check="alembic"]')).toHaveAttribute("data-status", "ok");

  const before = await db.locator("tr[data-backup]").count();
  await db.locator("#backup-now").click();
  await expect(db.locator("[data-backup-msg]")).toContainText("Backup manual-");
  await expect(db.locator("tr[data-backup]")).toHaveCount(before + 1);
  const top = db.locator("tr[data-backup]").first();
  await expect(top).toContainText("กดเอง");

  const star = top.locator("[data-star]");
  await star.click();
  await expect(db.locator("tr[data-backup]").first().locator("[data-star]")).toHaveAttribute("aria-pressed", "true");

  await db.getByRole("button", { name: "ตรวจอีกครั้ง" }).click();
  await expect(db.locator('[data-check="backup"]')).toHaveAttribute("data-status", "ok"); // fresh backup now

  // P6.12c: verify it really restores — in its own process on the server, followed step by step
  await db.locator("tr[data-backup]").first().locator("[data-verify]").click();
  const job = db.locator("[data-job]");
  await expect(job).toHaveAttribute("data-state", "ok", { timeout: 60_000 });
  await expect(job).toContainText("backup นี้ใช้กู้คืนได้");
  await expect(job.locator('[data-step="rows"]')).toHaveAttribute("data-status", "ok");
  await expect(job.locator('[data-step="cleanup"]')).toHaveAttribute("data-status", "ok");

  // D3.4 (§53.4): the verify is the BCP's latest, with how long the restore took; a drill is recorded and printed
  const bcp = db.locator("section.bcp");
  await expect(bcp.locator('[data-bcp="verify"]')).toContainText("กู้ใช้เวลา");
  await bcp.locator("[data-add-drill]").click();
  const form = bcp.locator(".bcp-form");
  await form.locator('[name="scenario"]').selectOption("S3");
  await form.locator('[name="started_at"]').fill("2026-12-01T09:00");
  await form.locator('[name="ended_at"]').fill("2026-12-01T10:35");
  await form.locator('[name="result"]').selectOption("pass");
  await form.locator('[name="people"]').fill("ผจก.IT, infra");
  await form.getByRole("button", { name: "บันทึก" }).click();
  const row = bcp.locator("tr[data-drill]").first();
  await expect(row).toContainText("1 ชม. 35 นาที / 2 ชม. 0 นาที");
  await expect(bcp.locator(".bcp-due")).toBeHidden();
  const href = await row.locator("[data-report]").getAttribute("href");
  const pdf = await page.request.get(href ?? "");
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");
});
