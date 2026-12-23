import { expect, test } from "./test";
import { login, prepare } from "./helpers";

/** Phase 8: Admin sets up alert mail in the "แจ้งเตือน" tab, sends a test, and sees what happened to it. */
test("Admin sets the alert mail sender and recipients, sends a test and sees it waiting for the mail server", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "one size is enough");
  await prepare(page);
  await login(page);
  await page.locator("#tab-alerts").click();
  const box = page.locator(".notify-box");
  await box.locator("summary").click();
  await expect(box.locator("input[name=sender]")).toHaveValue("it@example.com"); // the default
  await expect(box.locator("[data-smtp]")).toContainText("ยังไม่ได้ตั้งค่า SMTP"); // none in the e2e environment

  await box.locator("textarea[name=recipients]").fill("it@example.com\nit-team@example.com");
  await box.locator("input[name=min_severity][value=warn]").check();
  await box.getByRole("button", { name: "บันทึก" }).click();
  await expect(box.locator("[role=status]")).toHaveText("บันทึกแล้ว");
  const saved = await (await page.request.get("/api/v1/admin/notify")).json() as { settings: { recipients: string[]; min_severity: string } };
  expect(saved.settings.recipients).toEqual(["it@example.com", "it-team@example.com"]);
  expect(saved.settings.min_severity).toBe("warn");

  await box.locator("[data-act=test]").click();
  await expect(box.locator("[role=status]")).toContainText("ส่งอีเมลทดสอบถึง");
  const first = box.locator("[data-mail]").first();
  await expect(first).toContainText("ทดสอบ");
  await expect(first).toContainText("รอส่ง");
});

/** SPEC §20: the Teams Workflows address goes in once and never comes back; a test card waits in the log. */
test("Admin sets a Teams Workflows address, never sees it again, and queues a test card", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "one size is enough");
  const url = "https://prod-12.southeastasia.logic.azure.com/workflows/e2e/triggers/manual/paths/invoke?sig=E2ESECRET42";
  await prepare(page);
  await login(page);
  await page.locator("#tab-alerts").click();
  const box = page.locator(".notify-box");
  await box.locator("summary").click();
  await box.locator("input[name=teams_enabled]").check();
  await box.locator("input[name=teams_url]").fill(url);
  await box.getByRole("button", { name: "บันทึก" }).click();
  await expect(box.locator("[role=status]")).toHaveText("บันทึกแล้ว");

  await page.reload();
  await page.locator("#tab-alerts").click();
  await box.locator("summary").click();
  await expect(box.locator("[data-teams-hint]")).toContainText("••••ET42");
  await expect(box.locator("input[name=teams_url]")).toHaveValue("");
  expect(await page.content()).not.toContain("E2ESECRET42");
  const api = await (await page.request.get("/api/v1/admin/notify")).text();
  expect(api).not.toContain("E2ESECRET42");

  await box.locator("[data-act=teams-test]").click();
  await expect(box.locator("[role=status]")).toContainText("Teams");
  await expect(box.locator("[data-mail]").first()).toContainText("Teams · ทดสอบ · รอส่ง"); // e2e runs no monitoring process

  // leave it as it was for the other specs
  await box.locator("[data-act=teams-remove]").click();
  await box.locator("[data-act=teams-remove]").click();
  await expect(box.locator("[data-teams-hint]")).toHaveText("ยังไม่ได้ใส่ที่อยู่");
});

/** SPEC §22: the Discord webhook goes in once and never comes back; a test message waits in the log. */
test("Admin sets a Discord webhook, never sees it again, and queues a test message", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "one size is enough");
  const url = "https://discord.com/api/webhooks/9876543210/E2EDISCORDSECRET77";
  await prepare(page);
  await login(page);
  await page.locator("#tab-alerts").click();
  const box = page.locator(".notify-box");
  await box.locator("summary").click();
  await box.locator("input[name=discord_url]").fill("https://evil.example/api/webhooks/1/x");
  await box.locator("input[name=discord_enabled]").check();
  await box.getByRole("button", { name: "บันทึก" }).click();
  await expect(box.locator("[role=alert]")).toContainText("Discord"); // only Discord's own webhook addresses

  await box.locator("input[name=discord_url]").fill(url);
  await box.getByRole("button", { name: "บันทึก" }).click();
  await expect(box.locator("[role=status]")).toHaveText("บันทึกแล้ว");

  await page.reload();
  await page.locator("#tab-alerts").click();
  await box.locator("summary").click();
  await expect(box.locator("[data-discord-hint]")).toContainText("••••ET77");
  await expect(box.locator("input[name=discord_url]")).toHaveValue("");
  await expect(box.locator("input[name=discord_enabled]")).toBeChecked();
  expect(await page.content()).not.toContain("E2EDISCORDSECRET77");
  const api = await (await page.request.get("/api/v1/admin/notify")).text();
  expect(api).not.toContain("E2EDISCORDSECRET77");

  await box.locator("[data-act=discord-test]").click();
  await expect(box.locator("[role=status]")).toContainText("Discord");
  await expect(box.locator("[data-mail]").first()).toContainText("Discord · ทดสอบ · รอส่ง"); // e2e runs no monitoring process

  // leave it as it was for the other specs
  await box.locator("[data-act=discord-remove]").click();
  await box.locator("[data-act=discord-remove]").click();
  await expect(box.locator("[data-discord-hint]")).toHaveText("ยังไม่ได้ใส่ที่อยู่");
});
