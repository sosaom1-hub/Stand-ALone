import { type Page, expect, test } from "./test";
import { login, prepare, settle } from "./helpers";

interface Cam { th: number; ph: number; r: number; t: { x: number; y: number; z: number } }

const cam = (page: Page): Promise<Cam> =>
  page.evaluate(() => (window as unknown as { __itopsScene: { cameraState(): Cam } }).__itopsScene.cameraState());

async function canvasBox(page: Page) {
  const box = await page.locator(".scene canvas").boundingBox();
  if (!box) throw new Error("no 3D canvas");
  return { ...box, cx: box.x + box.width / 2, cy: box.y + box.height / 2 };
}

const moved = (a: Cam, b: Cam) => Math.hypot(a.t.x - b.t.x, a.t.z - b.t.z);

test.describe("3D camera", () => {
  test.beforeEach(async ({ page }) => {
    await prepare(page);
    await login(page);
    await settle(page, 1500);
  });

  test("right-drag and Shift+drag pan parallel to the floor without rotating", async ({ page }) => {
    const b = await canvasBox(page);
    const a = await cam(page);
    await page.mouse.move(b.cx, b.cy);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(b.cx + 160, b.cy + 40, { steps: 8 });
    await page.mouse.up({ button: "right" });
    const c = await cam(page);
    expect(moved(a, c)).toBeGreaterThan(1);
    expect(c.th).toBeCloseTo(a.th, 5);
    expect(c.ph).toBeCloseTo(a.ph, 5);
    expect(c.t.y).toBeCloseTo(a.t.y, 5);

    await page.keyboard.down("Shift");
    await page.mouse.move(b.cx, b.cy);
    await page.mouse.down();
    await page.mouse.move(b.cx - 160, b.cy, { steps: 8 });
    await page.mouse.up();
    await page.keyboard.up("Shift");
    const d = await cam(page);
    expect(moved(c, d)).toBeGreaterThan(1);
    expect(d.th).toBeCloseTo(a.th, 5);
    await expect(page.locator(".drawer")).not.toHaveClass(/\bon\b/); // a pan is not a click
  });

  test("left-drag still rotates", async ({ page }) => {
    const b = await canvasBox(page);
    const a = await cam(page);
    await page.mouse.move(b.cx, b.cy + 120);
    await page.mouse.down();
    await page.mouse.move(b.cx + 120, b.cy + 120, { steps: 6 });
    await page.mouse.up();
    const c = await cam(page);
    expect(Math.abs(c.th - a.th)).toBeGreaterThan(0.3);
  });

  test("WASD pans, Q/E rotates, F resets; keys are ignored while typing", async ({ page }) => {
    const home = await cam(page);
    await page.locator(".scene canvas").focus();
    for (let i = 0; i < 3; i++) await page.keyboard.press("d");
    const right = await cam(page);
    expect(moved(home, right)).toBeGreaterThan(1);
    await page.keyboard.press("w");
    expect(moved(right, await cam(page))).toBeGreaterThan(0.3);
    await page.keyboard.press("e");
    expect((await cam(page)).th).toBeGreaterThan(home.th);

    await page.keyboard.press("f");
    const reset = await cam(page);
    expect(moved(home, reset)).toBeLessThan(0.01);
    expect(reset.th).toBeCloseTo(home.th, 5);

    await page.getByRole("searchbox", { name: "ค้นหาอุปกรณ์" }).pressSequentially("wasd");
    expect(moved(reset, await cam(page))).toBe(0);
  });

  test("the wheel zooms toward the cursor, not the centre", async ({ page }) => {
    const b = await canvasBox(page);
    const a = await cam(page);
    await page.mouse.move(b.x + b.width * 0.8, b.cy);
    for (let i = 0; i < 4; i++) {
      await page.mouse.wheel(0, -100);
      await page.waitForTimeout(260); // let the wheel gesture latch expire between notches
    }
    const c = await cam(page);
    expect(c.r).toBeLessThan(a.r * 0.8);
    expect(moved(a, c)).toBeGreaterThan(0.5); // the focus point slid toward the cursor
  });

  test("double-click flies to that spot; panning stays within 3 m of the floor", async ({ page }) => {
    const b = await canvasBox(page);
    const a = await cam(page);
    await page.mouse.dblclick(b.x + b.width * 0.3, b.y + b.height * 0.6);
    const c = await cam(page);
    expect(c.r).toBeLessThan(a.r);
    expect(moved(a, c)).toBeGreaterThan(1);

    const drag = async () => {
      await page.mouse.move(b.x + 20, b.cy);
      await page.mouse.down({ button: "right" });
      await page.mouse.move(b.x + b.width - 20, b.cy, { steps: 4 });
      await page.mouse.up({ button: "right" });
    };
    for (let i = 0; i < 6; i++) await drag();
    const far = await cam(page);
    await drag();
    expect(moved(far, await cam(page))).toBeLessThan(0.01); // pinned at the edge limit
  });

  test("? opens the controls summary", async ({ page }) => {
    const btn = page.getByRole("button", { name: "วิธีควบคุมมุมมอง (?)" });
    await btn.click();
    const help = page.getByRole("dialog", { name: "วิธีควบคุมมุมมอง 3 มิติ" });
    await expect(help).toBeVisible();
    await expect(help).toContainText("ลากขวา");
    await expect(help).toHaveScreenshot("camera-help.png", { animations: "disabled" });
    await page.keyboard.press("Escape");
    await expect(help).toBeHidden();
    await page.locator("#view-2d").click();
    await expect(btn).toBeHidden();
  });
});
