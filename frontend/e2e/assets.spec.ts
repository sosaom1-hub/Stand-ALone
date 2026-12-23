import { type Page, expect, test } from "./test";
import { login, prepare } from "./helpers";

/** SPEC §16.7: the all-assets table. Restores what it changes (the added row is soft-deleted at the end). */
async function csrf(page: Page): Promise<string> {
  const me = await (await page.request.get("/api/v1/auth/me")).json() as { csrf_token: string };
  return me.csrf_token;
}

test("search and filters live in the URL, cells edit in place, and a conflict is shown", async ({ page }) => {
  await prepare(page);
  await login(page);
  await page.locator("#dashboard-btn").click();
  await expect(page).toHaveURL(/\/dashboard$/);
  const tablePage = page.locator(".assets-page");
  await expect(tablePage.locator("tbody tr[data-id]").first()).toBeVisible();

  await tablePage.locator("#assets-q").fill("Aruba AP");
  await expect(page).toHaveURL(/\/dashboard\?q=Aruba\+AP$/);
  const rows = tablePage.locator("tbody tr[data-id]");
  await expect(rows).toHaveCount(2);
  await page.reload(); // a shared link opens the same view
  await expect(page.locator("#assets-q")).toHaveValue("Aruba AP");
  await expect(rows).toHaveCount(2);

  // edit in place: custodian of Aruba AP #1, then put it back
  const ap = tablePage.locator("tbody tr[data-id]", { hasText: "Aruba AP #1" });
  const custodian = ap.locator('td[data-col="custodian"]');
  for (const value of ["ทีม IT ชั้น 1", ""]) {
    await custodian.dblclick();
    await custodian.locator("input").fill(value);
    await custodian.locator("input").press("Enter");
    await expect(custodian).toHaveText(value);
  }

  // someone else changes it first → the row says so and offers the latest value
  const id = await ap.getAttribute("data-id");
  const now = await (await page.request.get(`/api/v1/assets/${id}`)).json() as { version: number; vendor: string | null };
  const token = await csrf(page);
  const r = await page.request.patch(`/api/v1/assets/${id}`, { headers: { "X-CSRF-Token": token },
    data: { version: now.version, custodian: "อีกคน" } });
  expect(r.ok()).toBeTruthy();
  await custodian.dblclick();
  await custodian.locator("input").fill("ของฉัน");
  await custodian.locator("input").press("Enter");
  const note = tablePage.locator(`tr[data-note-for="${id}"]`);
  await expect(note).toContainText("มีคนแก้ก่อนคุณ");
  await expect(note).toContainText("อีกคน");
  await note.locator("[data-act=theirs]").click();
  await expect(custodian).toHaveText("อีกคน");
  const after = await (await page.request.get(`/api/v1/assets/${id}`)).json() as { version: number };
  await page.request.patch(`/api/v1/assets/${id}`, { headers: { "X-CSRF-Token": token }, data: { version: after.version, custodian: null } });

  // filter chip from the menu, then clear
  await tablePage.locator("#assets-clear").click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await tablePage.locator("details.filters > summary").click();
  // several types at once (q-asset-type-filter): a checkbox list with search, a count, ?type=a,b in the URL
  const types = tablePage.locator("details.k-multi[data-name=type]");
  await types.locator("summary").click();
  await types.locator("input[type=search]").fill("สวิตช์");
  await types.locator("input[value=switch]").check();
  await types.locator("input[type=search]").fill("");
  await types.locator("input[value=access_point]").check();
  await expect(page).toHaveURL(/type=switch,access_point$/);
  await expect(types.locator(".k-multi-n")).toHaveText("2");
  await expect(tablePage.locator('.fchip[data-filter="type"]')).toContainText("ประเภท:");
  const want = await (await page.request.get("/api/v1/assets?type=switch,access_point&page_size=1")).json() as { total: number };
  expect(want.total).toBeGreaterThan(2);
  await expect(tablePage.locator(".count")).toHaveText(`${want.total.toLocaleString("th-TH")} รายการ`);
  await page.screenshot({ path: test.info().outputPath("asset-type-filter.png") });
  await page.reload(); // the link keeps both
  await expect(tablePage.locator(".count")).toHaveText(`${want.total.toLocaleString("th-TH")} รายการ`);
  await tablePage.locator("details.filters > summary").click();
  await expect(types.locator("input:checked")).toHaveCount(2);
  await types.locator("summary").click();
  await types.locator("[data-act=none]").click();
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("add an asset waiting on a floor; 'ดูบนผัง' opens the floor with the device", async ({ page }) => {
  await prepare(page);
  await login(page, "/assets"); // q-assets-page: the register on its own
  const tablePage = page.locator(".assets-page");
  await expect(tablePage.locator("tbody tr[data-id]").first()).toBeVisible();

  await page.locator("#asset-add").click();
  const form = page.locator("#asset-add-form");
  await form.locator("[name=type_code]").selectOption("monitor");
  await form.locator("[name=name]").fill("จอทดสอบ E2E");
  await form.locator("[name=ip_address]").fill("10.0.0.999");
  await form.getByRole("button", { name: "บันทึก" }).click();
  await expect(form).toContainText("IP Address ไม่ถูกต้อง"); // never sent
  await form.locator("[name=ip_address]").fill("");
  await form.locator("[name=start_floor_id]").selectOption({ index: 1 });
  await form.getByRole("button", { name: "บันทึก" }).click();
  const added = tablePage.locator("tbody tr[data-id]", { hasText: "จอทดสอบ E2E" });
  await expect(added).toHaveClass(/is-new/);
  await expect(added.locator('td[data-col="location"]')).toContainText("รอจัดวาง");
  const newId = await added.getAttribute("data-id");

  // a placed device: jump to it on the floor
  await tablePage.locator("#assets-q").fill("Aruba AP #1");
  const ap = tablePage.locator("tbody tr[data-id]", { hasText: "Aruba AP #1" });
  await ap.locator('[data-act="show"]').click();
  await expect(page).toHaveURL(/\/floors\/1\?asset=/);
  await expect(page.locator(".drawer h2")).toHaveText("Aruba AP #1");

  // clean up: soft-delete the added row
  const a = await (await page.request.get(`/api/v1/assets/${newId}`)).json() as { version: number };
  const del = await page.request.delete(`/api/v1/assets/${newId}`, { headers: { "X-CSRF-Token": await csrf(page) },
    data: { version: a.version, reason: "e2e cleanup" } });
  expect(del.status()).toBe(204);
});
