import { expect, test } from "./test";
import { login, settle } from "./helpers";

// UX.1: the drawer's tab row is wider than the drawer. A tab chosen on the right stays in view after the drawer re-renders,
// and the edge that still hides tabs fades.
test("drawer tabs: the chosen tab stays in view and the hidden side fades", async ({ page }) => {
  await login(page);
  await settle(page);
  await page.locator(".asset-list [data-id]", { hasText: "ตู้ Rack 9U" }).click();
  const row = page.locator(".drawer .dtabs");
  await expect(row).toHaveClass(/more-r/);
  await expect(row).not.toHaveClass(/more-l/);

  const last = row.getByRole("tab").last();
  await last.click();
  await expect(last).toHaveAttribute("aria-selected", "true");
  await expect(row).toHaveClass(/more-l/);
  await expect.poll(async () => {
    const [r, t] = await Promise.all([row.boundingBox(), last.boundingBox()]);
    return !!r && !!t && t.x >= r.x && t.x + t.width <= r.x + r.width + 1;
  }).toBe(true);
});
