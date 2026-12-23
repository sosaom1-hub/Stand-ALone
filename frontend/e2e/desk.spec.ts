import { type Page, expect, test } from "./test";
import { login, prepare, settle } from "./helpers";

/** Seeded on the counter (backend/app/seed/floor1.py). */
const PC = "PC เคาน์เตอร์";

interface Placement { x_m: number; y_m: number; z_m: number; mount: string | null; version: number; floor_id: string; rotation_deg: number }
interface Scene {
  screenOf(x: number, y: number, z?: number): { x: number; y: number } | null;
  litDropSurface(): string | null;
  view(name: "all" | "top", instant?: boolean): void;
}

type Win = Window & { __itopsScene: Scene };
const screenOf = (page: Page, x: number, y: number, z: number) =>
  page.evaluate(([px, py, pz]) => (window as unknown as Win).__itopsScene.screenOf(px, py, pz), [x, y, z] as const);
const lit = (page: Page) => page.evaluate(() => (window as unknown as Win).__itopsScene.litDropSurface());

async function placement(page: Page, id: string): Promise<Placement> {
  const r = await page.request.get(`/api/v1/assets/${id}/placement`);
  expect(r.ok()).toBe(true);
  return (await r.json()) as Placement;
}

/** Drag the item at plan point `from` to plan point `to` in the 3D view (edit mode). */
async function drag3d(page: Page, from: [number, number, number], to: [number, number], check?: () => Promise<void>) {
  const a = await screenOf(page, from[0], from[1], from[2]);
  const b = await screenOf(page, to[0], to[1], 0.75);
  if (!a || !b) throw new Error("scene not ready");
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 12 });
  await check?.();
  await page.mouse.up();
}

test("3D: drag a PC off the counter and back onto it; the API records the mount and height", async ({ page }) => {
  await prepare(page);
  await login(page);
  const id = await page.locator(".asset-list [data-id]", { hasText: PC }).getAttribute("data-id");
  if (!id) throw new Error(`${PC} is missing from the seed`);
  const original = await placement(page, id);
  expect(original.mount).toBe("desk");

  try {
    await page.evaluate(() => (window as unknown as Win).__itopsScene.view("top", true)); // straight down: screen points map cleanly onto the plan
    await settle(page, 300);
    await page.locator("#edit-mode").click();

    // off the counter onto open floor (the counter spans y 1.82–3.95 m)
    await drag3d(page, [original.x_m, original.y_m, original.z_m + 0.1], [12.0, 6.0]);
    await expect.poll(async () => (await placement(page, id)).mount).toBe("floor");
    const down = await placement(page, id);
    expect(down.z_m).toBe(0);

    // and back up: the counter lights up while hovering, then the PC sits on its top
    await drag3d(page, [down.x_m, down.y_m, 0.1], [13.0, 2.9], async () => {
      expect(await lit(page)).not.toBeNull();
    });
    await expect.poll(async () => (await placement(page, id)).mount).toBe("desk");
    const up = await placement(page, id);
    expect(up.z_m).toBeCloseTo(0.75, 2);
    expect(up.y_m).toBeGreaterThan(1.82);
    expect(up.y_m).toBeLessThan(3.95);
    expect(await lit(page)).toBeNull();

    await page.locator(".asset-list [data-id]", { hasText: PC }).click();
    await expect(page.locator(".drawer")).toContainText("บนโต๊ะ (เคาน์เตอร์)");
  } finally {
    // later specs (visual baselines) expect the seeded layout
    const me = await (await page.request.get("/api/v1/auth/me")).json() as { csrf_token: string };
    const now = await placement(page, id);
    await page.request.put(`/api/v1/assets/${id}/placement`, {
      headers: { "X-CSRF-Token": me.csrf_token },
      data: { mode: "floor", version: now.version, floor_id: original.floor_id, x_m: original.x_m, y_m: original.y_m,
              z_m: original.z_m, rotation_deg: original.rotation_deg, mount: original.mount },
    });
  }
});
