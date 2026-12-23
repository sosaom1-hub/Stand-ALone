import { expect, test } from "./test";
import { prepare } from "./helpers";

/** The sign-in fields carry an icon on the left; typed text must start after it (user report, 2026-11-13). */
test("typed text never runs under the field icons", async ({ page }) => {
  await prepare(page);
  await page.goto("/");
  for (const name of ["username", "password"]) {
    const input = page.locator(`form#login input[name=${name}]`);
    await input.fill("admin");
    const icon = await input.locator("xpath=preceding-sibling::span[contains(@class,'lg-ic')]").boundingBox();
    const box = await input.boundingBox();
    const padLeft = await input.evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft));
    if (!icon || !box) throw new Error(`${name}: icon or field not on screen`);
    expect(box.x + padLeft, `${name}: text starts after the icon`).toBeGreaterThanOrEqual(icon.x + icon.width + 6);
  }
  // the eye button on the right must not cover the password text either
  const pw = page.locator("form#login input[name=password]");
  const padRight = await pw.evaluate((el) => parseFloat(getComputedStyle(el).paddingRight));
  expect(padRight).toBeGreaterThanOrEqual(40);
});
