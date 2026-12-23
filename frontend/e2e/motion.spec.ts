import { type Page, expect, test } from "./test";
import { login, prepare, settle } from "./helpers";

/** SPEC §16.6: one animation clock; the 3D view draws only while something moves. */
const frames = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __itopsScene: { frameCount(): number } }).__itopsScene.frameCount());

test("the 3D view idles when nothing moves and wakes up for a selection", async ({ page }) => {
  await prepare(page);
  await login(page);
  await settle(page, 2500); // the opening camera flight is over
  const a = await frames(page);
  await page.waitForTimeout(600);
  expect(await frames(page)).toBe(a); // idle: no frames drawn

  // selecting from the list flies the camera (and fades in the highlight), then it idles again
  await page.locator(".asset-list [data-id]", { hasText: "Aruba AP #1" }).click();
  await page.waitForTimeout(300);
  const b = await frames(page);
  expect(b).toBeGreaterThan(a);
  await settle(page, 2500);
  const c = await frames(page);
  await page.waitForTimeout(600);
  expect(await frames(page)).toBe(c);
});

test("reduced motion: the camera cuts instead of flying", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await prepare(page);
  await login(page);
  await page.waitForTimeout(400);
  const a = await frames(page);
  await page.locator(".asset-list [data-id]", { hasText: "Aruba AP #1" }).click();
  await page.waitForTimeout(400);
  const b = await frames(page);
  expect(b - a).toBeLessThanOrEqual(4); // one cut, not a 450ms flight
});
