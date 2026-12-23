import { type Page, expect, test } from "./test";
import { login, prepare } from "./helpers";

/** SPEC §27: a room's name label is dragged on the 2D plan, saved, and shown in the same spot after a reload. */
const ROOM = "ห้องระบบไฟ"; // backend/app/seed/floor1.py

interface Room { id: string; name: string; label_x_m: number | null; label_y_m: number | null; version: number }

async function room(page: Page): Promise<Room> {
  const b = (await (await page.request.get("/api/v1/buildings")).json()) as { floors: { id: string; level: number }[] }[];
  const floor = b[0]?.floors.find((f) => f.level === 1);
  if (!floor) throw new Error("floor 1 is missing from the seed");
  const d = (await (await page.request.get(`/api/v1/floors/${floor.id}`)).json()) as { rooms: Room[] };
  const r = d.rooms.find((x) => x.name === ROOM);
  if (!r) throw new Error(`${ROOM} is missing from the seed`);
  return r;
}

async function box(sel: ReturnType<Page["locator"]>) {
  const b = await sel.boundingBox();
  if (!b) throw new Error("label is not on screen");
  return b;
}

test("drag a room's name label in 2D; it stays after a reload and goes back to automatic", async ({ page }) => {
  await prepare(page);
  await login(page);
  await page.locator("#view-2d").click();
  const label = page.locator("svg.plan2d [data-k=rlabel]", { hasText: ROOM });
  await expect(label).toBeVisible();
  expect((await room(page)).label_x_m).toBeNull();
  const xy = async () => [Number(await label.getAttribute("x")), Number(await label.getAttribute("y"))];
  const auto = await xy();

  try {
    await page.locator("#edit-mode").click(); // opens the tools panel: measure the label after the layout settles
    await expect(label).toHaveClass(/drag/);
    const before = await box(label);
    const from = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 120, from.y + 80, { steps: 10 });
    await page.mouse.up();
    await expect.poll(async () => (await room(page)).label_x_m).not.toBeNull();
    const placed = await room(page);
    expect(placed.label_x_m).toBeGreaterThan(auto[0] ?? 0);
    expect(placed.label_y_m).toBeGreaterThan(auto[1] ?? 0);

    await page.reload();
    await page.locator("#view-2d").click({ timeout: 15_000 });
    await expect(label).toBeVisible();
    expect(await xy()).toEqual([placed.label_x_m, placed.label_y_m]);

    // the room panel puts it back
    await page.locator("#edit-mode").click();
    await page.locator("svg.plan2d [data-k=room]").first().click();
    await expect(page.locator("#room-label-pos")).toContainText("วางเอง");
    await page.locator("#room-label-auto").click();
    await expect.poll(async () => (await room(page)).label_x_m).toBeNull();
    await expect(page.locator("#room-label-pos")).toContainText("อัตโนมัติ");
    expect(await xy()).toEqual(auto);
  } finally {
    const r = await room(page); // leave the shared seed as it was for the screenshots that follow
    if (r.label_x_m !== null) {
      const me = (await (await page.request.get("/api/v1/auth/me")).json()) as { csrf_token: string };
      await page.request.patch(`/api/v1/rooms/${r.id}`, { headers: { "X-CSRF-Token": me.csrf_token },
        data: { version: r.version, label_x_m: null, label_y_m: null } });
    }
  }
});
