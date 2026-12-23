import { type Page, type Request, expect, test } from "./test";
import { login, prepare } from "./helpers";

type Beat = { view: string; floor_id?: string };
const isBeat = (r: Request) => r.method() === "POST" && r.url().endsWith("/api/v1/presence");
const beatOf = (r: Request) => r.postDataJSON() as Beat;
const nextBeat = (page: Page, view: string) => page.waitForRequest((r) => isBeat(r) && beatOf(r).view === view);

/** SPEC §16.10 + §16.18: see who is online and which floor they are on. */
test("the tab reports where it is; the header lists who is online", async ({ page }) => {
  await prepare(page);
  const onFloor = nextBeat(page, "floor");
  await login(page);
  expect(beatOf(await onFloor).floor_id).toBeTruthy();

  const btn = page.locator(".presence .pr-btn");
  await expect(btn).toHaveAttribute("aria-label", /ผู้ใช้ที่ออนไลน์ \d+ คน/);
  const me = (await (await page.request.get("/api/v1/presence")).json() as { display_name: string; view: string; floor_name: string | null }[])
    .find((p) => p.display_name === "E2E Tester");
  expect(me?.view).toBe("floor");
  expect(me?.floor_name).toBeTruthy();

  await btn.click();
  const list = page.locator("#presence-list");
  await expect(list).toBeVisible();
  await expect(list).toContainText("E2E Tester (คุณ)");
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(btn).toBeFocused();

  // changing page reports straight away, not after the 60 s heartbeat
  const onDash = nextBeat(page, "dashboard");
  await page.locator("#dashboard-btn").click();
  expect(beatOf(await onDash).floor_id).toBeUndefined();
});

test("a floor card shows who is looking at that floor", async ({ page }) => {
  await prepare(page);
  // someone else on floor 1, without needing a second account
  await page.route("**/api/v1/presence", async (r) => {
    const s = await (await page.request.get("/api/v1/dashboard/summary")).json() as { by_floor: { floor_id: string; level: number }[] };
    const f1 = s.by_floor.find((f) => f.level === 1);
    await r.fulfill({ json: [{ user_id: "x", display_name: "สมชาย ใจดี", role: "it_support", state: "active", view: "floor",
      floor_id: f1?.floor_id ?? null, floor_name: "ชั้น 1", last_seen_at: new Date().toISOString() }] });
  });
  await login(page, "/");
  const viewers = page.locator('.floor-card[data-floor="1"] .fc-viewers');
  await expect(viewers).toHaveAttribute("aria-label", "กำลังดูชั้นนี้: สมชาย ใจดี");
  await expect(viewers).toContainText("สจ");
});
