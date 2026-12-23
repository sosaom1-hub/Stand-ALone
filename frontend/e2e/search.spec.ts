import { expect, test } from "./test";
import { login, prepare } from "./helpers";

/** Task 16 / SPEC §9: find a device by name or code from anywhere and land on its floor with it open. */
test("search from the dashboard finds a switch inside a rack and opens it on its floor", async ({ page }) => {
  await prepare(page);
  await login(page, "/");
  await expect(page.locator(".assets-page")).toBeVisible(); // home is the dashboard
  await page.keyboard.press("Control+k");
  const box = page.locator("#global-search");
  await expect(box).toBeFocused();
  await box.fill("Cisco Switch #1");
  const option = page.getByRole("option").filter({ hasText: "Cisco Switch #1" });
  await expect(option).toBeVisible();
  await expect(option).toContainText("ชั้น 1");
  await box.press("Enter");
  await expect(page).toHaveURL(/\/floors\/1\?asset=/);
  await expect(page.locator(".assets-page")).toBeHidden();
  await expect(page.locator(".drawer h2")).toHaveText("Cisco Switch #1");
});

/** Q17: the same box finds pages and the sections inside them, and takes you there. */
test("search finds a module by name and jumps to it; a floor too", async ({ page }) => {
  await prepare(page);
  await login(page, "/");
  await page.keyboard.press("Control+k");
  const box = page.locator("#global-search");
  await box.fill("ma");
  const ma = page.getByRole("option").filter({ hasText: "MA คอมพิวเตอร์ประจำเดือน" });
  await expect(ma).toHaveAttribute("data-kind", "page");
  await expect(ma).toHaveAttribute("aria-selected", "true"); // pages come first
  await box.press("Enter");
  await expect(page).toHaveURL(/\/reports#ma$/); // Q19: the address names the tab
  await expect(page.locator("#ma-title")).toBeFocused();
  await expect(page.locator("#ma-title")).toBeInViewport();

  await page.keyboard.press("Control+k");
  await box.fill("ฐานข้อมูลทั้งหมด");
  await page.getByRole("option").filter({ hasText: "ฐานข้อมูลทั้งหมด (Excel)" }).click();
  await expect(page.locator("[data-report=full]")).toBeInViewport();

  await page.keyboard.press("Control+k");
  await box.fill("ชั้น 1");
  await page.getByRole("option").filter({ hasText: "ผังชั้น 3D / 2D" }).first().click();
  await expect(page).toHaveURL(/\/floors\/1/);
});
