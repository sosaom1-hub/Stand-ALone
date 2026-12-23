import { expect, test } from "./test";
import { login, prepare } from "./helpers";

/** q-assets-page: /assets is the register on its own; it fits 1440 px and becomes cards on a phone */
test("/assets shows the register without the dashboard, and fits 1440 px", async ({ page }) => {
  await prepare(page);
  await login(page, "/assets");
  const p = page.locator(".assets-page");
  await expect(p.locator("tbody tr[data-id]").first()).toBeVisible();
  await expect(page).toHaveURL(/\/assets$/);
  await expect(page.locator(".dash")).toHaveCount(0); // no cards or charts
  await expect(p.locator("h2#assets-title")).toHaveText("ทะเบียนทรัพย์สิน");
  const over = await p.locator(".k-table-wrap").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(over).toBeLessThanOrEqual(0);

  await p.locator(".k-cols summary", { hasText: "เลือกคอลัมน์" }).click();
  await p.locator('.k-cols li[data-col="vendor"] input').check();
  await expect(p.locator('thead th[data-col="vendor"]')).toBeVisible();
  await page.reload(); // the choice stays
  await expect(page.locator('.assets-page thead th[data-col="vendor"]')).toBeVisible();
});

test("/assets on a phone: one card per asset", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepare(page);
  await login(page, "/assets");
  const card = page.locator(".assets-page tbody tr[data-id]").first();
  await expect(card).toBeVisible();
  await expect(page.locator(".assets-page thead")).toBeHidden();
  expect(await card.evaluate((el) => getComputedStyle(el).display)).toBe("flex");
  const box = await card.boundingBox();
  expect(box && box.x + box.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
