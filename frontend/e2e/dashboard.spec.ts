import { expect, test } from "./test";
import { login, prepare } from "./helpers";

/** SPEC §16.8: home is the dashboard; its numbers are the server's; KPIs filter the table; cards open floors. */
test("home shows the dashboard with the server's numbers; a KPI filters the table; a floor card opens the floor", async ({ page }) => {
  await prepare(page);
  await login(page, "/");
  await expect(page).toHaveURL(/\/dashboard$/);
  const dash = page.locator(".assets-page");
  await expect(dash.locator("#dashboard-title")).toHaveText("ภาพรวม");
  await expect(dash.locator("[data-asof]")).toHaveText(/^ข้อมูล ณ \d{1,2} \S+ 25\d\d · \d\d:\d\d:\d\d$/);

  const s = await (await page.request.get("/api/v1/dashboard/summary")).json() as {
    totals: { assets: number; not_asset: number }; by_floor: { level: number; total: number }[] };
  await expect(dash.locator('[data-kpi="all"] b')).toHaveText(String(s.totals.assets));
  await expect(dash.locator('[data-kpi="not_asset"] b')).toHaveText(String(s.totals.not_asset));
  const f1 = s.by_floor.find((f) => f.level === 1);
  expect(f1).toBeTruthy();
  await expect(dash.locator('[data-floor="1"] .fc-total')).toContainText(String(f1?.total));

  // the table total equals the KPI
  await expect(dash.locator(".assets-page .count, .count").first()).toContainText(String(s.totals.assets));
  await dash.locator('[data-kpi="ok"]').click();
  await expect(page).toHaveURL(/\/dashboard\?status=ok$/);
  await expect(dash.locator('[data-kpi="ok"]')).toHaveAttribute("aria-pressed", "true");
  await expect(dash.locator('.fchip[data-filter="status"]')).toContainText("ปกติ");
  await dash.locator('[data-kpi="all"]').click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await dash.locator('[data-floor="1"]').click();
  await expect(page).toHaveURL(/\/floors\/1$/);
  await expect(page.locator(".assets-page")).toHaveCount(0);
  await expect(page.locator("#dashboard-btn")).not.toHaveAttribute("aria-current", "page"); // §37: the rail marks the open page
});

/** SPEC §37.3ค (NV.3): on a phone the rail gives way to a bar of five; "more" reaches every page in two taps. */
test("phone: the bottom bar and its 'more' sheet reach every page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepare(page);
  await login(page, "/");
  await expect(page.locator("#side-rail")).toBeHidden();
  const bar = page.locator("nav.bb");
  await expect(bar.locator(".bb-btn")).toHaveText(["หน้าแรก", "ผัง", "สแกน QR", "ทรัพย์สิน", "เพิ่มเติม"]);
  expect((await bar.locator(".bb-btn").first().boundingBox())?.height).toBeGreaterThanOrEqual(48);
  await bar.locator("[data-key=floors]").click();
  await expect(page).toHaveURL(/\/floors/);
  await expect(bar.locator("[data-key=floors]")).toHaveAttribute("aria-current", "page");

  const more = bar.locator(".bb-more");
  const keys = await page.locator("#bb-sheet a.bb-row").evaluateAll((as) => as.map((a) => [a.getAttribute("data-key"), a.getAttribute("href")]));
  expect(keys.length).toBeGreaterThan(8);
  for (const [key, href] of keys) {
    await more.click();
    await page.locator(`#bb-sheet [data-key="${key}"]`).click();
    await expect(page.locator("#bb-sheet")).toBeHidden();
    await expect(page).toHaveURL(new RegExp((href ?? "").replace(/[#?]/g, "\\$&") + "(/\\d+)?$")); // /floors lands on a floor
    await expect(page.locator(`#bb-sheet [data-key="${key}"]`)).toHaveAttribute("aria-current", "page");
  }
});
