import { expect, test } from "./test";
import { login, prepare } from "./helpers";

/**
 * q-floors-phone: /floors at 390 px - the header is one row, the 3D view takes at least 70% of the screen height,
 * the floors and the view buttons share one bar, and the search is an icon that opens across the whole width.
 */
test("floors at 390 px: a tall 3D view, one tool bar, the search opens full width", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "sets its own size");
  await page.setViewportSize({ width: 390, height: 844 });
  await prepare(page);
  await login(page, "/floors/1");
  const canvas = page.locator(".stage canvas").first();
  await expect(canvas).toBeVisible({ timeout: 15_000 });
  const c = await canvas.boundingBox();
  expect(c && c.height >= 0.7 * 844).toBe(true);
  await expect(canvas).toBeInViewport({ ratio: 0.9 });

  // the floor buttons sit in the tool bar, which is one row
  const bar = page.locator(".stage .bar");
  await expect(bar.locator(".floors button[aria-pressed=true]")).toBeVisible();
  const b = await bar.boundingBox();
  expect(b && b.height < 50).toBe(true);

  const header = await page.locator("header.top").boundingBox();
  expect(header && header.height <= 60).toBe(true);
  await page.locator("header.top .gs-box").click();
  const input = page.locator("#global-search");
  await expect(input).toBeFocused();
  await expect(input).toBeInViewport({ ratio: 1 });
  const box = await page.locator("header.top .gs-box").boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 390 && box.width >= 340).toBe(true);
  await input.fill("Cisco");
  await expect(page.locator(".gs-list")).toBeInViewport();
  await page.keyboard.press("Escape");
  await page.locator(".stage").click({ position: { x: 200, y: 400 } });
  const closed = await page.locator("header.top .gs-box").boundingBox();
  expect(closed && closed.width < 60).toBe(true);
});
