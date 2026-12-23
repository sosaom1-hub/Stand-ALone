import { expect, test } from "./test";
import { clearSpot, login, prepare, settle } from "./helpers";

type Scene = { view(name: "all" | "top", instant?: boolean): void };
type Pl = { mode: string; x_m: number | null; y_m: number | null; rotation_deg: number | null; version: number };

/** P6.15: IT devices in the arrange mode work like decor — panel, drag with a ghost, R / Delete / Ctrl+Z. */
test("a waiting device is found in the panel, dragged onto the 3D floor, turned, taken off and put back", async ({ page }) => {
  await prepare(page);
  await login(page);
  await settle(page, 1500);
  const csrf = (await (await page.request.get("/api/v1/auth/me")).json() as { csrf_token: string }).csrf_token;
  const h = { "X-CSRF-Token": csrf };
  const name = `PC รอวาง e2e ${Date.now()}`;
  const made = await (await page.request.post("/api/v1/assets", { headers: h, data: { name, type_code: "pc" } })).json() as { id: string };
  const placement = async () => (await (await page.request.get(`/api/v1/assets/${made.id}/placement`)).json()) as Pl;
  const summary = await (await page.request.get("/api/v1/dashboard/summary")).json() as { by_floor: { floor_id: string; level: number }[] };

  try {
    await page.evaluate(() => (window as unknown as { __itopsScene: Scene }).__itopsScene.view("top", true));
    await settle(page, 300);
    await page.locator("#edit-mode").click();
    const panel = page.locator("#device-panel");
    await expect(panel).toBeVisible(); // opens with the arrange mode
    await panel.locator("#device-q").fill(name);
    const card = panel.locator(`[data-asset="${made.id}"]`);
    await expect(card).toBeVisible();

    const spot = await clearSpot(page, summary.by_floor.find((f) => f.level === 1)?.floor_id ?? ""); // not under a panel
    const box = await page.locator(".scene canvas").boundingBox();
    if (!box) throw new Error("no canvas");
    await card.dragTo(page.locator(".scene canvas"), { targetPosition: { x: spot.sx - box.x, y: spot.sy - box.y } });
    await expect(page.locator(".toast")).toContainText(`วาง ${name} แล้ว`);
    await expect.poll(async () => (await placement()).mode).toBe("floor");
    const p = await placement();
    expect(Math.abs((p.x_m ?? 0) - spot.x)).toBeLessThan(0.3);
    expect(Math.abs((p.y_m ?? 0) - spot.y)).toBeLessThan(0.3);
    await expect(card).toBeHidden(); // no longer waiting
    await expect(page.locator(".drawer h2")).toHaveText(name); // selected

    await page.locator(".scene canvas").focus();
    await page.keyboard.press("r");
    await expect.poll(async () => (await placement()).rotation_deg).toBe(90);
    await page.keyboard.press("Delete");
    await expect.poll(async () => (await placement()).mode).toBe("unplaced");
    expect((await page.request.get(`/api/v1/assets/${made.id}`)).status()).toBe(200); // still in the register
    await page.keyboard.press("Control+z");
    await expect.poll(async () => (await placement()).mode).toBe("floor");
    expect((await placement()).rotation_deg).toBe(90);
  } finally {
    const a = await (await page.request.get(`/api/v1/assets/${made.id}`)).json() as { version: number };
    const pl = await placement();
    if (pl.mode !== "unplaced") await page.request.put(`/api/v1/assets/${made.id}/placement`, { headers: h, data: { mode: "unplaced", version: pl.version } });
    await page.request.delete(`/api/v1/assets/${made.id}`, { headers: h, data: { version: a.version, reason: "ลบหลังทดสอบ e2e" } });
  }
});
