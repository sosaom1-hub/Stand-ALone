import { type APIRequestContext, type Page, expect, test } from "./test";
import { E2E_PASSWORD, clearSpot, login, prepare, settle } from "./helpers";

/**
 * Task 21: the main flows end to end, as SPEC §13 states them — what other specs check one feature at a time,
 * here as one person would do it, with a reload in between so nothing is only in the page's memory.
 * Named zz- to run last (one worker, files in name order, one shared database): it leaves a user behind — users
 * are never deleted — and the users page screenshot in users.spec.ts must not see it.
 */
test.beforeEach(() => test.skip(test.info().project.name !== "desktop", "flows, not layouts: one size is enough"));

const csrfOf = async (r: APIRequestContext) => ((await (await r.get("/api/v1/auth/me")).json()) as { csrf_token: string }).csrf_token;
type AssetJson = { id: string; version: number; deleted_at: string | null; delete_reason: string | null };
type PlacementJson = { mode: string; version: number; rotation_deg: number | null; u_start: number | null };

async function floor1(page: Page): Promise<string> {
  const b = await (await page.request.get("/api/v1/buildings")).json() as { floors: { id: string; level: number }[] }[];
  const f = b.flatMap((x) => x.floors).find((x) => x.level === 1);
  if (!f) throw new Error("floor 1 is seeded for e2e");
  return f.id;
}
async function openInDrawer(page: Page, id: string): Promise<void> {
  await page.locator(`.asset-list [data-id="${id}"]`).click();
  await expect(page.locator(".drawer")).toBeVisible();
}

test("add → turn → delete with a reason → still gone after a reload → back from the history page, every step recorded", async ({ page }) => {
  await prepare(page);
  await login(page);
  const csrf = await csrfOf(page.request);
  const h = { "X-CSRF-Token": csrf };
  const fid = await floor1(page);
  const spot = await clearSpot(page, fid);
  const name = `PC flow ${Date.now()}`;

  // add (the register) and put it on the plan
  const made = await (await page.request.post("/api/v1/assets", { headers: h, data: { name, type_code: "pc" } })).json() as AssetJson;
  expect((await page.request.put(`/api/v1/assets/${made.id}/placement`, { headers: h,
    data: { mode: "floor", version: 0, floor_id: fid, x_m: spot.x, y_m: spot.y } })).status()).toBe(200);
  await page.reload();
  await expect(page.locator(`.asset-list [data-id="${made.id}"]`)).toBeVisible();

  // turn it in the arrange mode (a layout change), then delete it with a reason
  await page.locator("#edit-mode").click();
  await openInDrawer(page, made.id);
  await page.locator(".drawer #rotate").click();
  await expect.poll(async () => ((await (await page.request.get(`/api/v1/assets/${made.id}/placement`)).json()) as PlacementJson).rotation_deg)
    .toBe(90);
  await page.locator(".drawer #delete").click();
  await page.locator(".drawer #delete-form button[type=submit]").click();
  await expect(page.locator("#delete-err")).toContainText("เหตุผล"); // a reason is required
  await page.locator(".drawer #delete-form input[name=reason]").fill("ส่งคืนผู้ให้เช่า (ทดสอบ)");
  await page.locator(".drawer #delete-form button[type=submit]").click();
  await expect(page.locator(`.asset-list [data-id="${made.id}"]`)).toHaveCount(0);

  await page.reload(); // it is gone for real, not just from this page
  await expect(page.locator(".asset-list [data-id]").first()).toBeVisible();
  await expect(page.locator(`.asset-list [data-id="${made.id}"]`)).toHaveCount(0);
  const gone = await (await page.request.get(`/api/v1/assets/${made.id}`)).json() as AssetJson;
  expect(gone.deleted_at).not.toBeNull(); // soft delete: the row stays
  expect(gone.delete_reason).toBe("ส่งคืนผู้ให้เช่า (ทดสอบ)");

  // bring it back from the history page (Admin): revert the delete
  await page.locator("#edit-mode").click();
  await page.goto("/history");
  const hist = page.locator(".history-page");
  await hist.locator("select[name=entity]").selectOption("asset");
  const row = hist.locator(".rev", { hasText: name }).first();
  await expect(row).toBeVisible();
  await row.locator("[data-act=revert]").click();
  await row.locator("[data-act=revert]").click(); // confirm
  await expect.poll(async () => ((await (await page.request.get(`/api/v1/assets/${made.id}`)).json()) as AssetJson).deleted_at).toBeNull();

  // the whole story is in the device's history
  const events = await (await page.request.get(`/api/v1/assets/${made.id}/events`)).json() as { kind: string }[];
  const kinds = events.map((e) => e.kind);
  for (const k of ["created", "deleted", "reverted"]) expect(kinds, k).toContain(k);
});

test("a taken U slot is refused by the API and by the drawer; the device stays where it was", async ({ page }) => {
  await prepare(page);
  await login(page);
  const csrf = await csrfOf(page.request);
  const fl = await (await page.request.get(`/api/v1/floors/${await floor1(page)}`)).json() as {
    assets: { asset: { id: string; name: string }; placement: PlacementJson & { container_id: string | null } }[] };
  const sw2 = fl.assets.find((a) => a.asset.name === "Cisco Switch #2"); // U8, under Switch #1 at U9
  if (!sw2) throw new Error("Cisco Switch #2 is seeded for e2e");
  expect(sw2.placement.u_start).toBe(8);

  const api = await page.request.put(`/api/v1/assets/${sw2.asset.id}/placement`, { headers: { "X-CSRF-Token": csrf },
    data: { mode: "rack_u", version: sw2.placement.version, container_id: sw2.placement.container_id, u_start: 9, u_height: 1 } });
  expect(api.status()).toBe(409);
  expect(((await api.json()) as { error: { code: string } }).error.code).toBe("U_SLOT_OCCUPIED");

  await page.locator("#edit-mode").click();
  await openInDrawer(page, sw2.asset.id);
  const form = page.locator(".drawer #u-form");
  await form.locator("input[name=u_start]").fill("9");
  await form.locator("button[type=submit]").click();
  await expect(page.locator(".drawer")).toContainText("ช่อง U9 มี Cisco Switch #1 อยู่แล้ว"); // says what is in the way
  await page.reload();
  const after = await (await page.request.get(`/api/v1/assets/${sw2.asset.id}/placement`)).json() as PlacementJson;
  expect(after.u_start).toBe(8);
});

test("an IT Operator sees every floor and device but changes nothing; the API refuses at the source", async ({ page, browser }) => {
  await prepare(page);
  await login(page);
  const csrf = await csrfOf(page.request);
  const username = `op${Date.now() % 1_000_000}`;
  const made = await page.request.post("/api/v1/users", { headers: { "X-CSRF-Token": csrf },
    data: { username, display_name: "ผู้ดูอย่างเดียว", role: "it_operator" } });
  expect(made.status()).toBe(201);
  const temp = ((await made.json()) as { temporary_password: string }).temporary_password;

  const ctx = await browser.newContext();
  const op = await ctx.newPage();
  await prepare(op);
  await op.goto("/floors/1");
  await op.locator("input[name=username]").fill(username);
  await op.locator("input[name=password]").fill(temp);
  await op.locator("button[type=submit]").click();
  const fresh = `${E2E_PASSWORD}-op`;
  await expect(op.locator("h1")).toContainText("ตั้งรหัสผ่านใหม่"); // must change the temporary password first
  await expect(op.getByLabel("รหัสผ่านปัจจุบัน (ชั่วคราว)")).toHaveCount(0); // typed a moment ago: not asked again (UX.56)
  await op.getByLabel("รหัสผ่านใหม่ (อย่างน้อย 12 ตัวอักษร)").fill(fresh);
  await op.getByLabel("ยืนยันรหัสผ่านใหม่").fill(fresh);
  await op.locator("button[type=submit]").click();
  await expect(op.locator(".asset-list [data-id]").first()).toBeVisible();
  await settle(op, 500);

  await expect(op.locator("#edit-mode")).toHaveCount(0); // no arrange mode
  const id = await op.locator(".asset-list [data-id]").first().getAttribute("data-id");
  await op.locator(`.asset-list [data-id="${id ?? ""}"]`).click();
  await op.locator('.drawer [data-tab="asset"]').click();
  await expect(op.locator("#edit-asset")).toHaveCount(0); // no edit button

  // even straight at the API, with a valid session and CSRF token
  const opCsrf = await csrfOf(op.request);
  const a = await (await op.request.get(`/api/v1/assets/${id ?? ""}`)).json() as AssetJson;
  const tries = [
    await op.request.patch(`/api/v1/assets/${a.id}`, { headers: { "X-CSRF-Token": opCsrf }, data: { version: a.version, notes: "x" } }),
    await op.request.post("/api/v1/assets", { headers: { "X-CSRF-Token": opCsrf }, data: { name: "ไม่ควรได้", type_code: "pc" } }),
    await op.request.delete(`/api/v1/assets/${a.id}`, { headers: { "X-CSRF-Token": opCsrf }, data: { version: a.version, reason: "ทดสอบ" } }),
  ];
  expect(tries.map((r) => r.status())).toEqual([403, 403, 403]);
  await ctx.close();
});

test("Admin restores the whole database from a backup: what came after it is gone, the system carries on", async ({ page }) => {
  test.setTimeout(180_000);
  await prepare(page);
  await login(page);
  const h = { "X-CSRF-Token": await csrfOf(page.request) };
  const b = await (await page.request.post("/api/v1/admin/backups", { headers: h })).json() as { id: string };
  const later = `หลัง backup ${Date.now()}`;
  expect((await page.request.post("/api/v1/assets", { headers: h, data: { name: later, type_code: "pc" } })).status()).toBe(201);

  await page.goto("/database");
  const db = page.locator(".db-page");
  await db.locator(`tr[data-backup="${b.id}"] [data-restore]`).click();
  const form = db.locator("form#restore-form");
  await expect(form).toContainText("backup สถานะปัจจุบันก่อน");
  await form.locator("input[name=confirm]").fill(b.id);
  await form.locator("input[name=password]").fill(E2E_PASSWORD);
  await form.locator("button[type=submit]").click();
  const job = db.locator("[data-job]");
  await expect(job).toHaveAttribute("data-state", "ok", { timeout: 150_000 });
  await expect(job.locator('[data-step="swap"]')).toHaveAttribute("data-status", "ok");

  // the system carries on, on the restored database: what was added after the backup is not there
  await job.getByRole("link", { name: "เข้าสู่ระบบใหม่" }).click();
  if (await page.locator("input[name=username]").count()) {
    await page.locator("input[name=username]").fill("e2e");
    await page.locator("input[name=password]").fill(E2E_PASSWORD);
    await page.locator("button[type=submit]").click();
  }
  await expect(page.locator(".asset-list [data-id]").first()).toBeVisible();
  const found = await (await page.request.get(`/api/v1/search?q=${encodeURIComponent(later)}`)).json() as unknown[];
  expect(found).toEqual([]);
  const health = await (await page.request.get("/api/v1/health")).json() as { maintenance: boolean };
  expect(health.maintenance).toBe(false);
});
