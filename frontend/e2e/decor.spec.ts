import { type Page, expect, test } from "./test";
import { clearSpot, login, prepare, settle } from "./helpers";

type Scene = {
  stats(): { calls: number; models: number }; renderNow(): void; setDecorVisible(on: boolean): void; addDemoDevices(n: number): void;
  screenOf(x: number, y: number, z?: number): { x: number; y: number } | null; decorScreenOf(id: string): { x: number; y: number } | null;
  frameCount(): number; zoom(d: 1 | -1): void; view(name: "all" | "top", instant?: boolean): void;
};
type Fx = { id: string; kind: string; x_m: number; y_m: number; w_m: number; d_m: number; rotation_deg: number; version: number; props: Record<string, unknown> };
/** set PERF=1 to enforce the fps budget on a real GPU (see models.spec.ts) */
const PERF = Boolean((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env["PERF"]);
const fps = (page: Page, ms: number) => page.evaluate((span) => new Promise<number>((done) => {
  const scene = (window as unknown as { __itopsScene: Scene }).__itopsScene;
  let n = 0;
  const f0 = scene.frameCount(), t0 = performance.now();
  const tick = () => {
    n++;
    scene.zoom(n % 2 ? 1 : -1);
    if (performance.now() - t0 < span) requestAnimationFrame(tick);
    else done(((scene.frameCount() - f0) * 1000) / (performance.now() - t0));
  };
  requestAnimationFrame(tick);
}), ms);
/** draw a frame now, then count it: headless animation frames come seconds apart, so the last one may be stale */
const stats = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as { __itopsScene: Scene }).__itopsScene;
  s.renderNow();
  return s.stats();
});
const MODELS = ["plant-tall", "plant-desk", "planter-box", "filing-2", "locker", "bookshelf", "chair-office", "sofa", "bin", "lamp-floor"];

/** SPEC §16.12 budget: copies of a model share one draw call, so 100 decor items cost about as much as 10. */
test("a hundred decor items add draw calls per model, not per item, and can be hidden", async ({ page }) => {
  await prepare(page);
  await login(page);
  await settle(page, 1500); // the camera's fly-in is over
  const before = (await stats(page)).calls;

  const csrf = (await (await page.request.get("/api/v1/auth/me")).json() as { csrf_token: string }).csrf_token;
  const summary = await (await page.request.get("/api/v1/dashboard/summary")).json() as { by_floor: { floor_id: string; level: number }[] };
  const floorId = summary.by_floor.find((f) => f.level === 1)?.floor_id ?? "";
  const plan = await (await page.request.get(`/api/v1/floors/${floorId}`)).json() as { floor: { width_m: number; depth_m: number } };
  const made: { id: string; version: number }[] = [];
  try {
    for (let i = 0; i < 100; i++) {
      const r = await page.request.post("/api/v1/fixtures", { headers: { "X-CSRF-Token": csrf }, data: {
        floor_id: floorId, kind: "decor", props: { model: MODELS[i % MODELS.length] },
        x_m: 1 + (i % 10) * ((plan.floor.width_m - 2) / 10), y_m: 1 + Math.floor(i / 10) * ((plan.floor.depth_m - 2) / 10),
        w_m: 0.4, d_m: 0.4, h_m: 0.8 } });
      expect(r.status(), await r.text()).toBe(201);
      made.push(await r.json() as { id: string; version: number });
    }
    await page.reload();
    await expect(page.locator(".asset-list [data-id]").first()).toBeVisible();
    await settle(page, 1500);
    const withDecor = (await stats(page)).calls;
    // 10 models; with the shadow pass each can be drawn twice
    expect(withDecor - before).toBeLessThanOrEqual(MODELS.length * 2);
    expect(withDecor).toBeLessThanOrEqual(300);

    // SPEC §16.12: floor 1 + 200 devices + 100 decor ≤ 300 draw calls. Devices are instanced too (P6.14b):
    // one call per model and part, and all their pins together are one call.
    await page.evaluate(() => (window as unknown as { __itopsScene: Scene }).__itopsScene.addDemoDevices(200));
    await settle(page, 1500); // counted with the camera at rest, so level of detail is the same both times
    const full = await stats(page);
    expect(full.models).toBe(211);
    expect(full.calls).toBeLessThanOrEqual(300);

    // the toolbar button hides decor for an equipment-only view; what it saves is decor's whole cost
    await page.locator("#hide-decor").click();
    const hidden = (await stats(page)).calls; // drawn now, same camera
    expect(full.calls - hidden).toBeGreaterThan(0);
    expect(full.calls - hidden).toBeLessThanOrEqual(MODELS.length * 2);
    await page.locator("#hide-decor").click();
    await settle(page, 300);

    const f = await fps(page, 3000);
    test.info().annotations.push({ type: "perf", description: `100 decor + 200 devices: ${f.toFixed(1)} fps, ${full.calls} draw calls` });
    console.log(`perf (100 decor + 200 devices): ${f.toFixed(1)} fps · ${full.calls} draw calls (decor ${full.calls - hidden})`);
    if (PERF) expect(f).toBeGreaterThanOrEqual(50);
  } finally {
    for (const x of made) await page.request.delete(`/api/v1/fixtures/${x.id}`, { headers: { "X-CSRF-Token": csrf }, data: { version: x.version } });
  }
});

test("decorating like a game: search ต้นไม้, drag it onto the 3D floor, then R / Ctrl+D / Delete / Ctrl+Z", async ({ page }) => {
  await prepare(page);
  await login(page);
  await settle(page, 1500);
  const csrf = (await (await page.request.get("/api/v1/auth/me")).json() as { csrf_token: string }).csrf_token;
  const summary = await (await page.request.get("/api/v1/dashboard/summary")).json() as { by_floor: { floor_id: string; level: number }[] };
  const floorId = summary.by_floor.find((f) => f.level === 1)?.floor_id ?? "";
  const decor = async () => ((await (await page.request.get(`/api/v1/floors/${floorId}`)).json()) as { fixtures: Fx[] })
    .fixtures.filter((f) => f.props["model"] === "plant-tall");
  const before = (await decor()).map((f) => f.id);

  try {
    await page.evaluate(() => (window as unknown as { __itopsScene: Scene }).__itopsScene.view("top", true));
    await settle(page, 300);
    await page.locator("#edit-mode").click();
    await page.locator("#decor-btn").click();
    const panel = page.locator("#decor-panel");
    await expect(panel).toBeVisible();
    await panel.locator("#decor-q").fill("ต้นไม้");
    await expect(panel.locator("[data-model]")).toHaveCount(4);
    const card = panel.locator('[data-model="plant-tall"]');
    await expect(card.locator("img")).toHaveAttribute("src", /^data:image\/png/); // drawn from the real model

    const spot = await clearSpot(page, floorId); // open floor, not under a panel
    const box = await page.locator(".scene canvas").boundingBox();
    if (!box) throw new Error("no canvas");
    await card.dragTo(page.locator(".scene canvas"), { targetPosition: { x: spot.sx - box.x, y: spot.sy - box.y } });
    await expect(page.locator(".toast")).toContainText("วางต้นไม้กระถางสูงแล้ว");
    await expect.poll(async () => (await decor()).length).toBe(before.length + 1);
    const plant = (await decor()).find((f) => !before.includes(f.id));
    if (!plant) throw new Error("the plant was not saved");
    expect(Math.abs(plant.x_m - spot.x)).toBeLessThan(0.3);
    expect(Math.abs(plant.y_m - spot.y)).toBeLessThan(0.3);

    // pick it in 3D and use the keys
    await settle(page, 600);
    const at = await page.evaluate((id) => (window as unknown as { __itopsScene: Scene }).__itopsScene.decorScreenOf(id), plant.id);
    if (!at) throw new Error("plant not on screen");
    await page.mouse.move(at.x, at.y);
    await expect(page.locator(".scene .tip")).toHaveText("ต้นไม้กระถางสูง"); // its name on hover
    await page.mouse.click(at.x, at.y);
    await page.keyboard.press("r");
    await expect.poll(async () => (await decor()).find((f) => f.id === plant.id)?.rotation_deg).toBe(90);
    await page.keyboard.press("Control+d");
    await expect.poll(async () => (await decor()).length).toBe(before.length + 2);
    await page.keyboard.press("Delete"); // the copy is the one picked now
    await expect.poll(async () => (await decor()).length).toBe(before.length + 1);
    await page.keyboard.press("Control+z");
    await expect.poll(async () => (await decor()).length).toBe(before.length + 2);
  } finally {
    for (const f of await decor()) {
      if (!before.includes(f.id)) await page.request.delete(`/api/v1/fixtures/${f.id}`, { headers: { "X-CSRF-Token": csrf }, data: { version: f.version } });
    }
  }
});

test("3D arrange mode: drag a placed plant to a new spot - it moves, the camera stays put, Ctrl+Z puts it back", async ({ page }) => {
  await prepare(page);
  await login(page);
  await settle(page, 1500);
  const csrf = (await (await page.request.get("/api/v1/auth/me")).json() as { csrf_token: string }).csrf_token;
  const summary = await (await page.request.get("/api/v1/dashboard/summary")).json() as { by_floor: { floor_id: string; level: number }[] };
  const floorId = summary.by_floor.find((f) => f.level === 1)?.floor_id ?? "";
  const arrange = async () => {
    await page.evaluate(() => (window as unknown as { __itopsScene: Scene }).__itopsScene.view("top", true));
    await settle(page, 300);
    await page.locator("#edit-mode").click();
    await settle(page, 300);
  };
  await arrange(); // the device panel opens with it: the spot must be open canvas then
  const spot = await clearSpot(page, floorId);
  const made = await page.request.post("/api/v1/fixtures", { headers: { "X-CSRF-Token": csrf }, data: {
    floor_id: floorId, kind: "decor", x_m: spot.x, y_m: spot.y, z_m: 0, w_m: 0.5, d_m: 0.5, h_m: 1.6, rotation_deg: 0, props: { model: "plant-tall" } } });
  expect(made.ok(), await made.text()).toBe(true);
  const plant = (await made.json()) as Fx;
  const now = async () => ((await (await page.request.get(`/api/v1/floors/${floorId}`)).json()) as { fixtures: Fx[] })
    .fixtures.find((f) => f.id === plant.id);

  try {
    await page.reload();
    await settle(page, 1500);
    await arrange();
    // grab where it stands (top view: straight down onto it), so 1 m on the floor is 1 m for the plant
    const at = await page.evaluate(([x, y]) => (window as unknown as { __itopsScene: Scene }).__itopsScene.screenOf(x, y), [spot.x, spot.y] as const);
    const to = await page.evaluate(([x, y]) => (window as unknown as { __itopsScene: Scene }).__itopsScene.screenOf(x, y), [spot.x + 1, spot.y] as const);
    const corner = () => page.evaluate(() => (window as unknown as { __itopsScene: Scene }).__itopsScene.screenOf(0, 0));
    const before = await corner();
    if (!at || !to) throw new Error("plant not on screen");
    const open = (p: { x: number; y: number }) => page.evaluate(({ x, y }) => document.elementFromPoint(x, y) === document.querySelector(".scene canvas"), p);
    expect(await open(at)).toBe(true);
    expect(await open(to)).toBe(true);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await page.mouse.up();
    const off = (v: number | undefined, want: number) => Math.abs((v ?? -99) - want); // snap 0.05 m
    await expect.poll(async () => off((await now())?.x_m, spot.x + 1)).toBeLessThan(0.2);
    expect(off((await now())?.y_m, spot.y)).toBeLessThan(0.2);
    expect(await corner()).toEqual(before); // dragging decor does not orbit the camera
    await page.keyboard.press("Control+z");
    await expect.poll(async () => (await now())?.x_m).toBe(spot.x);
  } finally {
    const f = await now();
    if (f) await page.request.delete(`/api/v1/fixtures/${f.id}`, { headers: { "X-CSRF-Token": csrf }, data: { version: f.version } });
  }
});
