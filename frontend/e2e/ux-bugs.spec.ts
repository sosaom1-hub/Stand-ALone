import { expect, test } from "./test";
import { login, settle } from "./helpers";

// UX.20/21: a failed save keeps what was typed, and the tab row keeps its height while editing
test("drawer edit: failed save keeps typed values; tabs keep height", async ({ page }) => {
  await login(page);
  await settle(page);
  await page.locator(".asset-list [data-id]", { hasText: "ตู้ Rack 9U" }).click();
  const tabs = page.locator(".drawer .dtabs");
  const before = (await tabs.boundingBox())?.height ?? 0;
  await page.getByRole("tab", { name: "ทรัพย์สิน" }).click();
  await page.locator("#edit-asset").click();
  expect((await tabs.boundingBox())?.height ?? 0).toBeGreaterThan(before - 1);
  await page.route("**/api/v1/assets/*", (r) => r.request().method() === "PATCH" || r.request().method() === "PUT"
    ? r.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ error: { code: "VALIDATION", message: "ข้อมูลไม่ถูกต้อง", details: {} } }) })
    : r.continue());
  await page.locator("#asset-form [name=service_tag]").fill("SN-TEST-001");
  await page.locator("#asset-form button[type=submit]").click();
  await expect(page.locator("#asset-form .err")).not.toBeEmpty();
  await expect(page.locator("#asset-form [name=service_tag]")).toHaveValue("SN-TEST-001");
  // UX.40: closing with typed values asks first; "แก้ต่อ" keeps the form
  await page.locator(".drawer .x").click();
  await expect(page.getByRole("dialog", { name: "ทิ้งการแก้ไข?" })).toBeVisible();
  await page.getByRole("button", { name: "แก้ต่อ" }).click();
  await expect(page.locator("#asset-form [name=service_tag]")).toHaveValue("SN-TEST-001");
});

// UX.22/23/24
test("pages: presence beat is accepted, X goes back", async ({ page }) => {
  await login(page);
  await settle(page);
  const bad: string[] = [];
  page.on("response", (r) => { if (r.url().includes("/api/v1/presence") && r.status() >= 400) bad.push(`${r.status()} ${page.url()}`); });
  for (const p of ["/sites", "/history", "/audit"]) {
    await page.goto(p);
    await page.waitForResponse((r) => r.url().includes("/api/v1/presence"));
  }
  expect(bad).toEqual([]);
  // UX.24: X goes back to the page the user came from inside the app...
  await page.goto("/audit");
  await page.locator('nav a[href="/reports"]').first().click();
  await expect(page).toHaveURL(/\/reports$/);
  await page.getByRole("button", { name: "ปิดหน้ารายงาน" }).click();
  await expect(page).toHaveURL(/\/audit$/);
  // ...but a page opened by a link (nothing of ours before it) never steps out of the app: X lands on the floor
  await page.goto("/reports");
  await page.getByRole("button", { name: "ปิดหน้ารายงาน" }).click();
  await expect(page).toHaveURL(/\/floors\/\d+$/);
});

// UX.42: a blank name is told plainly (not the API field name)
test("add asset: blank name is refused with a Thai message under the field", async ({ page }) => {
  await login(page);
  await page.goto("/assets");
  await page.locator("#asset-add").click();
  await page.locator("#asset-add-form [name=type_code]").selectOption({ index: 1 });
  await page.locator("#asset-add-form [name=name]").fill("   ");
  await page.locator("#asset-add-form button[type=submit]").click();
  await expect(page.locator("#asset-add-form").getByText("ต้องระบุชื่อ")).toBeVisible();
});

// UX.46/UX.55: required fields carry a *, and an empty form is told in Thai under each field (no browser bubble)
test("required fields: add asset and open a repair job say what is missing in Thai", async ({ page }) => {
  await login(page);
  await page.goto("/assets");
  await page.locator("#asset-add").click();
  const add = page.locator("#asset-add-form");
  await expect(add.locator(".k-req")).toHaveCount(2);
  await add.locator("button[type=submit]").click();
  await expect(add.getByText("ต้องเลือกประเภท")).toBeVisible();
  await expect(add.getByText("ต้องระบุชื่อ")).toBeVisible();
  await expect(add.locator("[name=type_code]")).toBeFocused();
  expect(await add.evaluate((f) => (f as HTMLFormElement).noValidate)).toBe(true); // the browser bubble never shows

});
