import { expect, test } from "./test";
import { login, prepare, settle } from "./helpers";

/**
 * Task 20: the app runs under its production Content-Security-Policy (vite.config.ts serves it in e2e mode) —
 * only this origin, no inline script or style, no eval. Every page is opened; any violation fails.
 */
test("every page runs under the strict CSP without a single violation", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "one browser size is enough for the policy");
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => w.__csp.push(`${e.violatedDirective} ← ${e.blockedURI || "inline"} @ ${e.sourceFile}:${e.lineNumber}`));
  });
  const violations = () => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
  await prepare(page);

  const res = await page.goto("/floors/1");
  expect(res?.headers()["content-security-policy"]).toContain("script-src 'self'");
  // the policy is really enforced, and this test would see a breach
  await page.evaluate(() => { const d = document.createElement("div"); d.setAttribute("style", "color:red"); document.body.append(d); });
  await expect.poll(async () => (await violations()).length).toBeGreaterThan(0);
  await page.evaluate(() => { (window as unknown as { __csp: string[] }).__csp = []; });
  await login(page, "/floors/1");
  expect(await page.evaluate(() => document.documentElement.dataset["theme"])).toBe("dark"); // /theme.js ran
  await settle(page, 1500);

  await page.locator("#edit-mode").click(); // arrange mode: decor and device thumbnails (data: images)
  await page.locator("#decor-btn").click();
  await expect(page.locator(".decor-card img").first()).toBeVisible();
  await page.locator("#edit-mode").click();
  await page.locator("#view-2d").click();
  await expect(page.locator("svg.plan2d")).toBeVisible();

  await page.locator("#side-rail .rail-fold").click(); // nav B: the ระบบ group starts folded
  for (const [btn, sel] of [["#dashboard-btn", ".assets-page"], ["#reports-btn", null], ["#history-btn", null],
    ["#import-btn", null], ["#db-btn", null]] as const) {
    const b = page.locator(btn);
    if (await b.count() === 0 || !(await b.isVisible())) continue; // grouped under a menu on some layouts
    await b.click();
    if (sel) await expect(page.locator(sel)).toBeVisible();
    await page.waitForTimeout(400);
  }
  expect(await violations()).toEqual([]);
});
