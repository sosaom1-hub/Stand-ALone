import { expect, test } from "./test";
import { login, prepare } from "./helpers";

/** SPEC §16.5: is_asset, who changed it, comments as plain text. Restores what it changes. */
test("is_asset change, 'added by / last changed', and a comment written, edited and deleted", async ({ page }) => {
  await prepare(page);
  await login(page);
  await page.locator(".asset-list [data-id]", { hasText: "Aruba AP #1" }).click();
  const drawer = page.locator(".drawer");
  await expect(drawer.locator("h2")).toHaveText("Aruba AP #1");
  await expect(drawer.locator(".tag.own")).toHaveText("เป็นทรัพย์สิน");

  // เป็นทรัพย์สิน → ไม่เป็น, then back
  await drawer.locator("[data-tab=asset]").click();
  await expect(drawer.locator("dd.who").first()).toContainText(/\d{1,2} \S+ 25\d\d \d\d:\d\d/); // Thai Buddhist-era date
  for (const [value, label] of [["false", "ไม่เป็นทรัพย์สิน"], ["true", "เป็นทรัพย์สิน"]] as const) {
    await drawer.locator("#edit-asset").click();
    await drawer.locator("select[name=is_asset]").selectOption(value);
    await drawer.locator("form#asset-form button[type=submit]").click();
    await expect(drawer.locator(".tag.own")).toHaveText(label);
  }
  await expect(drawer.locator("dd.who").nth(1)).toContainText("E2E Tester");

  // comment: markup stays text
  await drawer.locator("[data-tab=comments]").click();
  const box = drawer.locator("form#comment-form textarea");
  await box.fill("<b>ทดสอบ</b> https://example.com");
  await box.press("Control+Enter");
  const item = drawer.locator("[data-comment]").first();
  await expect(item.locator(".c-body")).toHaveText("<b>ทดสอบ</b> https://example.com");
  await expect(item.locator("b", { hasText: "ทดสอบ" })).toHaveCount(0);
  await expect(item.locator("a")).toHaveCount(0);

  await item.locator("[data-act=edit]").click();
  await item.locator("textarea").fill("แก้แล้ว");
  await item.locator("button[type=submit]").click();
  await expect(item).toContainText("แก้ไขแล้ว");

  await item.locator("[data-act=delete]").click();
  await item.locator("[data-act=delete]").click(); // confirm
  await expect(item).toContainText("ข้อความถูกลบ");
});
