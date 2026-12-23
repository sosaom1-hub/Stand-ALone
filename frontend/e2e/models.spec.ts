import { type Page, expect, test } from "./test";
import { login, prepare, settle } from "./helpers";

interface Scene {
  stats(): { calls: number; triangles: number; models: number };
  addDemoDevices(n: number): void;
  view(name: "all" | "top", instant?: boolean): void;
}
type Win = Window & { __itopsScene: Scene };
/** set PERF=1 to enforce the fps budget (playwright.config.ts then renders on the GPU instead of swiftshader) */
const PERF = Boolean((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env["PERF"]);
const stats = (page: Page) => page.evaluate(() => (window as unknown as Win).__itopsScene.stats());

/** frames per second over `ms`, counted with requestAnimationFrame in the page */
/**
 * Frames per second while the camera keeps moving. The scene idles when nothing moves (SPEC §16.6), so the
 * camera is nudged every tick and the result counts frames the scene actually drew, not just rAF ticks.
 */
const fps = (page: Page, ms: number) => page.evaluate((span) => new Promise<number>((done) => {
  type S = { frameCount(): number; zoom(d: 1 | -1): void };
  const scene = (window as unknown as { __itopsScene: S }).__itopsScene;
  let n = 0;
  const f0 = scene.frameCount();
  const t0 = performance.now();
  const tick = () => {
    n++;
    scene.zoom(n % 2 ? 1 : -1); // keep the camera in motion so every frame is drawn
    if (performance.now() - t0 < span) requestAnimationFrame(tick);
    else done(((scene.frameCount() - f0) * 1000) / (performance.now() - t0));
  };
  requestAnimationFrame(tick);
}), ms);

test.describe("3D models", () => {
  test.beforeEach(async ({ page }) => {
    await prepare(page);
    await login(page);
    await settle(page, 1500);
  });

  test("floor 1 stays within the draw-call budget; turning shadows off saves a pass", async ({ page }) => {
    const on = await stats(page);
    expect(on.models).toBe(11);
    expect(on.calls).toBeLessThanOrEqual(250);
    await page.locator("#shadows").click();
    await expect(page.locator("#shadows")).toHaveAttribute("aria-pressed", "false");
    await settle(page, 300);
    const off = await stats(page);
    expect(off.calls).toBeLessThan(on.calls);
    await page.reload();
    await expect(page.locator("#shadows")).toHaveAttribute("aria-pressed", "false"); // remembered
    await page.locator("#shadows").click();
  });

  test("200 extra devices still render smoothly (fps budget enforced with PERF=1 on a real GPU)", async ({ page }) => {
    await page.evaluate(() => (window as unknown as Win).__itopsScene.addDemoDevices(200));
    await settle(page, 800);
    const s = await stats(page);
    expect(s.models).toBe(211);
    const f = await fps(page, 3000);
    test.info().annotations.push({ type: "perf", description: `${f.toFixed(1)} fps, ${s.calls} draw calls, ${s.triangles} triangles` });
    console.log(`perf: ${f.toFixed(1)} fps · ${s.calls} draw calls · ${s.triangles} triangles`);
    if (PERF) expect(f).toBeGreaterThanOrEqual(50);
  });
});
