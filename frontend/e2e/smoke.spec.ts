import { expect, test } from "./test";
import { login, prepare, settle } from "./helpers";

test.describe("main flow", () => {
  test.beforeEach(async ({ page }) => prepare(page));

  test("login → floor 1 → device drawer → 2D → back to 3D", async ({ page }) => {
    await login(page);
    await expect(page).toHaveURL(/\/floors\/1$/);
    await expect(page.locator(".asset-list [data-id]")).toHaveCount(11);

    await page.locator(".asset-list [data-id]", { hasText: "Aruba AP #1" }).click();
    const drawer = page.locator(".drawer");
    await expect(drawer).toHaveClass(/\bon\b/);
    await expect(drawer.locator("h2")).toHaveText("Aruba AP #1");
    await expect(page).toHaveURL(/\?asset=/);

    await page.locator("#view-2d").click();
    await expect(page.locator("svg.plan2d [data-k=room]")).toHaveCount(2);
    await expect(page.locator("svg.plan2d image")).toHaveAttribute("href", /\/plan-images\/.+\/file$/);

    await page.locator("#view-3d").click();
    await expect(page.locator(".scene canvas")).toBeVisible();
    await settle(page, 500);
  });

  test("a deep link opens the device", async ({ page }) => {
    await login(page);
    const id = await page.locator(".asset-list [data-id]", { hasText: "Cisco Switch #1" }).getAttribute("data-id");
    await page.goto(`/floors/1?asset=${id}`);
    await expect(page.locator(".drawer h2")).toHaveText("Cisco Switch #1");
  });
});
