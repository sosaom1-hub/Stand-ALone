import { expect, test } from "./test";
import { login, prepare } from "./helpers";

/**
 * SPEC §38 (ST.1, ST.3): ไซต์งาน from the side menu — head office is there already; add a site, its page opens
 * with the device table locked to it, add a device to it, open the page again by its address after a reload,
 * and a site still holding a device in use cannot close. The device is removed and the site closed at the end
 * so the specs after this one see head office's devices only.
 */
test("sites: add a site, its devices, deep link, cannot close while in use", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "one size is enough for the flow");
  await prepare(page);
  await login(page);
  await page.locator('.rail-link[data-key="sites"]').click();
  await expect(page).toHaveURL(/\/sites$/);
  const pg = page.locator(".sites-page");
  await expect(pg.locator('[data-site="HQ"]')).toContainText("สำนักงานใหญ่");
  await expect(page.locator('.rail-link[data-key="sites"]')).toHaveAttribute("aria-current", "page");

  await pg.locator("[data-act=add-site]").click();
  const form = page.locator("form#site-form-new");
  await form.locator("[name=code]").fill("e2e1");
  await form.locator("[name=name]").fill("ไซต์ทดสอบ e2e");
  await form.locator("[name=province_code]").selectOption("21");
  await form.locator("[name=contact_phone]").fill("081-000-0000");
  await page.getByRole("button", { name: "เพิ่มไซต์" }).last().click();
  await expect(form).toHaveCount(0);
  await expect(page).toHaveURL(/\/sites\/E2E1$/); // saving opens the site
  await expect(pg.locator("#site-title")).toHaveText("ไซต์ทดสอบ e2e");
  await expect(pg.locator(".rj-facts")).toContainText("ระยอง");
  await expect(page.locator('.rail-link[data-key="sites"]')).toHaveAttribute("aria-current", "page");

  // a device added here belongs to the site, and the table shows only the site's devices
  await page.locator("#asset-add").click();
  const add = page.locator("#asset-add-form");
  await add.locator("[name=type_code]").selectOption("pc");
  await add.locator("[name=name]").fill("NB ไซต์ e2e");
  await add.getByRole("button", { name: "บันทึก" }).click();
  const rows = pg.locator("tbody tr[data-id]");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("NB ไซต์ e2e");
  await expect(pg.locator('[data-tile="devices"] b')).toHaveText("0"); // counts are as of opening; reload below

  await page.reload();
  await expect(pg.locator("#site-title")).toHaveText("ไซต์ทดสอบ e2e");
  await expect(pg.locator('[data-tile="devices"] b')).toHaveText("1");
  await expect(rows).toHaveCount(1);

  await pg.locator("[data-act=close-site]").click();
  const close = page.locator("form#site-close-form");
  await close.locator("[name=reason]").fill("ทดสอบ");
  await page.getByRole("button", { name: "จบไซต์" }).last().click();
  await expect(close).toContainText("ยังมีอุปกรณ์ใช้งานอยู่ในไซต์ 1 ชิ้น");
  await page.keyboard.press("Escape");

  // tidy up: the device goes, then the site can close
  const me = await (await page.request.get("/api/v1/auth/me")).json() as { csrf_token: string };
  const h = { "X-CSRF-Token": me.csrf_token };
  const id = await rows.first().getAttribute("data-id");
  const a = await (await page.request.get(`/api/v1/assets/${id}`)).json() as { version: number };
  expect((await page.request.delete(`/api/v1/assets/${id}`, { headers: h, data: { version: a.version, reason: "e2e" } })).ok()).toBe(true);
  const sites = await (await page.request.get("/api/v1/sites")).json() as { id: string; code: string; version: number }[];
  const s = sites.find((x) => x.code === "E2E1");
  if (!s) throw new Error("the site added above is missing");
  const r = await page.request.post(`/api/v1/sites/${s.id}/close`, { headers: h, data: { version: s.version, closed_on: "2026-11-30", reason: "e2e" } });
  expect(r.ok()).toBe(true);
});

/**
 * SPEC §38 ST.4: pick a device in a site's table → "โอนย้ายไซต์" → slip TR-… with its PDF → the device is now at the
 * other site, the slip shows on both, its history says "โอนย้ายไซต์" → closing that site sends what is left back on
 * one slip. Both sites are closed and the device removed at the end, so later specs see head office only.
 */
test("sites: transfer a device to another site with a slip, then close a site moving what is left", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "one size is enough for the flow");
  await prepare(page);
  await login(page);
  const me = await (await page.request.get("/api/v1/auth/me")).json() as { csrf_token: string };
  const hd = { "X-CSRF-Token": me.csrf_token };
  for (const [code, name] of [["E2EA", "ไซต์ต้นทาง e2e"], ["E2EB", "ไซต์ปลายทาง e2e"]]) {
    expect((await page.request.post("/api/v1/sites", { headers: hd, data: { code, name, kind: "construction" } })).ok()).toBe(true);
  }

  await page.goto("/sites/E2EA");
  const pg = page.locator(".sites-page");
  await expect(pg.locator("#site-title")).toHaveText("ไซต์ต้นทาง e2e");
  await page.locator("#asset-add").click();
  const add = page.locator("#asset-add-form");
  await add.locator("[name=type_code]").selectOption("pc");
  await add.locator("[name=name]").fill("NB โอน e2e");
  await add.getByRole("button", { name: "บันทึก" }).click();
  const rows = pg.locator("tbody tr[data-id]");
  await expect(rows).toHaveCount(1);
  const id = await rows.first().getAttribute("data-id");

  await rows.first().locator("input[type=checkbox]").check();
  await pg.locator("#bulk-transfer").click();
  const dlg = page.locator("dialog.lic-dlg");
  await dlg.locator("[name=to_site_id]").selectOption({ label: "ไซต์ปลายทาง e2e (E2EB)" });
  await dlg.locator("[name=sender]").fill("MANEE SUKSAI");
  await dlg.getByRole("button", { name: "โอน 1 รายการ" }).click();
  await expect(dlg.locator(".tr-done")).toContainText(/TR-\d{4}-\d{4}/);
  const pdf = await page.request.get(await dlg.locator("[data-act=slip]").getAttribute("href") ?? "");
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toContain("pdf");
  await dlg.locator("footer").getByRole("button", { name: "ปิด" }).click();

  await expect(rows).toHaveCount(0); // gone from the first site
  await expect(pg.locator(".tr-row")).toContainText("ออกไป ไซต์ปลายทาง e2e");
  await page.goto("/sites/E2EB");
  await expect(rows).toHaveCount(1);
  await expect(pg.locator(".tr-row")).toContainText("เข้าจาก ไซต์ต้นทาง e2e");
  await rows.first().click();
  const drawer = page.locator(".drawer.on"); // the floor view keeps a second, hidden drawer
  await drawer.locator('[data-tab="history"]').click();
  await expect(drawer).toContainText("โอนย้ายไซต์");
  await page.keyboard.press("Escape");

  // closing the second site moves what is left on one slip
  await pg.locator("[data-act=close-site]").click();
  const close = page.locator("form#site-close-form");
  await close.locator("[name=reason]").fill("ทดสอบ");
  await close.locator("[name=transfer_to_site_id]").selectOption({ label: "ไซต์ต้นทาง e2e (E2EA)" });
  await page.getByRole("button", { name: "จบไซต์" }).last().click();
  await expect(close).toHaveCount(0);
  const back = await (await page.request.get(`/api/v1/assets/${id}`)).json() as { version: number; site_id: string };
  const sites = await (await page.request.get("/api/v1/sites")).json() as { id: string; code: string; version: number; status: string }[];
  const a = sites.find((x) => x.code === "E2EA");
  expect(back.site_id).toBe(a?.id);
  expect(sites.find((x) => x.code === "E2EB")?.status).toBe("closed");

  // tidy up
  expect((await page.request.delete(`/api/v1/assets/${id}`, { headers: hd, data: { version: back.version, reason: "e2e" } })).ok()).toBe(true);
  expect((await page.request.post(`/api/v1/sites/${a?.id}/close`, { headers: hd,
    data: { version: a?.version, closed_on: "2026-11-30", reason: "e2e" } })).ok()).toBe(true);
});

/** SPEC §38.5 (ST.2): the sites the list shows are pins on the map of Thailand; a pin opens its site. */
test("sites map: a pin per site, named on hover, opens the site", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "one size is enough for the flow");
  await prepare(page);
  // this test only (not prepare(): the visual baselines keep their motion): an open pin's ring pulses forever,
  // and Playwright waits for the pin to stand still before it hovers or clicks
  await page.emulateMedia({ reducedMotion: "reduce" });
  await login(page, "/sites");
  const me = await (await page.request.get("/api/v1/auth/me")).json() as { csrf_token: string };
  const r = await page.request.post("/api/v1/sites", { headers: { "X-CSRF-Token": me.csrf_token },
    data: { code: "MAP1", name: "ไซต์แผนที่ e2e", province_code: "50" } }); // no coordinates: the province's middle
  expect(r.status()).toBe(201);
  await page.reload();
  const map = page.locator(".sites-page .tm");
  await expect(map.locator(".tm-land")).toBeVisible();
  const pin = map.locator('.tm-pin[data-pin="MAP1"]');
  await expect(map.locator('.tm-pin[data-pin="HQ"]')).toHaveCount(1);
  // the dot, not the <g>: an open pin's ring pulses forever, so the <g>'s box is never stable for Playwright
  const dot = pin.locator(".tm-dot");
  await dot.hover();
  await expect(map.locator(".tm-tip")).toHaveText("ไซต์แผนที่ e2e · เชียงใหม่ · อุปกรณ์ 0 ชิ้น");
  // zoom in twice and drag: the pin keeps its size on screen and still opens its site (q24-fault)
  const size = async () => (await dot.boundingBox())?.width ?? 0;
  await page.mouse.move(0, 0); // off the pin: hover enlarges it
  const before = await size();
  await map.getByRole("button", { name: "ซูมเข้า" }).click();
  await map.getByRole("button", { name: "ซูมเข้า" }).click();
  await expect(map).toHaveClass(/is-zoomed/);
  expect(Math.abs((await size()) - before)).toBeLessThan(2);
  const box = await map.locator("svg.tm-svg").boundingBox();
  if (box) { // drag the map a little: it pans, and the drag does not open a site
    await page.mouse.move(box.x + 20, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + 60, box.y + 60, { steps: 5 });
    await page.mouse.up();
  }
  await expect(page).toHaveURL(/\/sites$/);
  await map.getByRole("button", { name: "ดูทั้งประเทศ" }).click();
  await expect(map).not.toHaveClass(/is-zoomed/);
  await dot.click();
  await expect(page).toHaveURL(/\/sites\/MAP1$/);
  await expect(page.locator("#site-title")).toHaveText("ไซต์แผนที่ e2e");
  // tidy up: later specs see head office only
  const s = await (await page.request.get("/api/v1/sites")).json() as { id: string; code: string; version: number }[];
  const x = s.find((y) => y.code === "MAP1");
  expect((await page.request.post(`/api/v1/sites/${x?.id}/close`, { headers: { "X-CSRF-Token": me.csrf_token },
    data: { version: x?.version, closed_on: "2026-11-30", reason: "e2e" } })).ok()).toBe(true);
});
