/**
 * `test` for every spec: Playwright's own, plus a warm-up the first time a browser starts.
 *
 * The e2e browser draws WebGL on the CPU (swiftshader). The first time a browser draws the floor and the
 * building it compiles their shaders, which roughly doubles the first sign-in (≈10 s instead of ≈5 s;
 * measured 2026-11-26: a fresh browser on a warm server is as slow as a cold start, the API answers in
 * < 100 ms). That cost belongs to the browser, so a global setup cannot pay it; this worker fixture does, in the
 * very browser the specs use, before the first spec - and again whenever Playwright starts a new browser
 * (a new worker after a failure).
 */
import { test as base } from "@playwright/test";
import { E2E_PASSWORD, E2E_USER, prepare } from "./helpers";

export * from "@playwright/test";

export const test = base.extend<object, { warm: undefined }>({
  warm: [async ({ browser }, use, workerInfo) => {
    // desktop size whatever the project: the dashboard button is on the desktop rail; the shaders are the same
    const ctx = await browser.newContext({ baseURL: workerInfo.project.use.baseURL ?? "", viewport: { width: 1440, height: 900 },
      locale: "th-TH", timezoneId: "Asia/Bangkok" });
    const page = await ctx.newPage();
    await prepare(page);
    await page.goto("/floors/1");
    await page.locator("input[name=username]").fill(E2E_USER);
    await page.locator("input[name=password]").fill(E2E_PASSWORD);
    await page.locator("button[type=submit]").click();
    // the slow part being paid here: its own waits, not the specs' (a cold browser on a busy machine)
    await page.locator(".asset-list [data-id]").first().waitFor({ timeout: 90_000 }); // the floor
    await page.locator("#dashboard-btn").click();
    await page.locator(".assets-page tbody tr[data-id]").first().waitFor({ timeout: 90_000 }); // the building
    await ctx.close();
    await use(undefined);
  }, { scope: "worker", auto: true, timeout: 120_000 }],
});
