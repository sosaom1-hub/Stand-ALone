import { type Locator, expect, test } from "./test";
import { login, prepare } from "./helpers";

/** wait for the drawer's slide-in so boxes are measured where it rests */
async function box(l: Locator) {
  const b = await l.boundingBox();
  if (!b) throw new Error("not on screen");
  return b;
}
const rest = (l: Locator) => l.evaluate((el) => Promise.all(el.getAnimations().map((x) => x.finished)));

/** SPEC §16.6 floating panels: drag, remember, minimise, Esc on the top one, "จัดหน้าต่างใหม่", phone = bottom sheet. */
test("the drawer drags by its header, stays inside the stage, and comes back after a reload", async ({ page }) => {
  await prepare(page);
  await login(page);
  await page.evaluate(() => localStorage.removeItem("itops.panels.v1"));
  await page.locator(".asset-list [data-id]", { hasText: "Aruba AP #1" }).click();
  const drawer = page.locator(".drawer");
  await expect(drawer.locator("h2")).toHaveText("Aruba AP #1");
  await expect(drawer).toHaveAttribute("role", "dialog");
  const stage = (await box(page.locator("#stage")));
  const head = (await box(drawer.locator(".dh h2")));
  await page.mouse.move(head.x + 10, head.y + 5);
  await page.mouse.down();
  await page.mouse.move(stage.x + 120, stage.y + 140, { steps: 6 });
  await page.mouse.up();
  const moved = (await box(drawer));
  expect(moved.x).toBeLessThan(stage.x + 200);

  // far outside: at least 48px of the header stays on screen
  const h2 = (await box(drawer.locator(".dh h2")));
  await page.mouse.move(h2.x + 5, h2.y + 5);
  await page.mouse.down();
  await page.mouse.move(stage.x + stage.width + 800, stage.y + stage.height + 800, { steps: 4 });
  await page.mouse.up();
  const out = (await box(drawer));
  expect(out.x).toBeLessThanOrEqual(stage.x + stage.width - 48 + 1);
  expect(out.y).toBeLessThanOrEqual(stage.y + stage.height - 48 + 1);

  await page.reload();
  await expect(drawer.locator("h2")).toHaveText("Aruba AP #1"); // the deep link reopens it…
  await rest(drawer);
  const again = (await box(drawer));
  expect(Math.abs(again.x - out.x)).toBeLessThan(2); // …where it was left
  expect(Math.abs(again.y - out.y)).toBeLessThan(2);

  // "จัดหน้าต่างใหม่" puts it back at the right edge
  await page.locator("#user-menu-btn").click(); // account menu
  await page.locator("#panels-reset").click();
  const back = (await box(drawer));
  expect(back.x + back.width).toBeGreaterThan(stage.x + stage.width - 40);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("itops.panels.v1"))).toBeNull();
});

test("minimise to a chip and back; Esc closes only the panel on top", async ({ page }) => {
  await prepare(page);
  await login(page);
  await page.evaluate(() => localStorage.removeItem("itops.panels.v1"));
  await page.locator(".asset-list [data-id]", { hasText: "Aruba AP #1" }).click();
  const drawer = page.locator(".drawer");
  await expect(drawer.locator("h2")).toHaveText("Aruba AP #1");
  await drawer.getByRole("button", { name: "ย่อ รายละเอียดอุปกรณ์" }).click();
  await expect(drawer).toBeHidden();
  const chip = page.locator(".fp-chip", { hasText: "รายละเอียดอุปกรณ์" });
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(drawer).toBeVisible();
  await expect(chip).toBeHidden();

  // camera help opened after the drawer is on top: first Esc closes it, the second the drawer
  await page.locator("#stage").focus();
  await page.keyboard.press("?");
  const help = page.locator(".cam-help");
  await expect(help).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
});

test("Alt+arrow on the header moves the panel by 16px", async ({ page }) => {
  await prepare(page);
  await login(page);
  await page.evaluate(() => localStorage.removeItem("itops.panels.v1"));
  await page.locator(".asset-list [data-id]", { hasText: "Aruba AP #1" }).click();
  const drawer = page.locator(".drawer");
  await expect(drawer.locator("h2")).toHaveText("Aruba AP #1");
  await rest(drawer);
  const before = (await box(drawer));
  await drawer.getByRole("button", { name: "ย่อ รายละเอียดอุปกรณ์" }).focus();
  await page.keyboard.press("Alt+ArrowLeft");
  await page.keyboard.press("Alt+ArrowLeft");
  const after = (await box(drawer));
  expect(Math.round(before.x - after.x)).toBe(32);
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 800 } });
  test("panels are bottom sheets that don't drag", async ({ page }) => {
    await prepare(page);
    await login(page);
    await page.evaluate(() => localStorage.removeItem("itops.panels.v1"));
    await page.locator(".asset-list [data-id]", { hasText: "Aruba AP #1" }).click();
    const drawer = page.locator(".drawer");
    await expect(drawer.locator("h2")).toHaveText("Aruba AP #1");
  await expect(drawer.locator("h2")).toHaveText("Aruba AP #1");
    await expect(drawer).toHaveClass(/fp-sheet/);
    const before = (await box(drawer));
    const h2 = (await box(drawer.locator(".dh h2")));
    await page.mouse.move(h2.x + 5, h2.y + 5);
    await page.mouse.down();
    await page.mouse.move(h2.x + 5, h2.y - 200, { steps: 4 });
    await page.mouse.up();
    expect((await box(drawer)).y).toBeCloseTo(before.y, 0);
    await expect(drawer.locator(".fp-grip")).toBeHidden();
  });
});
