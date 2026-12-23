import { type Page } from "@playwright/test";
import { expect, test } from "./test";
import { login, prepare } from "./helpers";

/** SPEC §45: an admin edits an employee; the Audit Log shows who, what, and the field before → after, masked when sealed. */
async function csrf(page: Page): Promise<string> {
  const me = await (await page.request.get("/api/v1/auth/me")).json() as { csrf_token: string };
  return me.csrf_token;
}

test("audit log: an edit shows up with before and after, filtered by module and text", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "one size");
  await prepare(page, "light");
  await login(page, "/floors/1");
  const h = { "X-CSRF-Token": await csrf(page) };
  const e = await (await page.request.post("/api/v1/employees", { headers: h,
    data: { emp_code: "AU-001", full_name: "มานี สุขใส", position: "Clerk", phone: "02-000-1111" } })).json() as { id: string; version: number };
  expect((await page.request.patch(`/api/v1/employees/${e.id}`, { headers: h,
    data: { version: e.version, position: "Lead", phone: "02-000-2222" } })).ok()).toBe(true);

  await page.goto("/audit");
  const pg = page.locator(".audit-page");
  await expect(pg.locator("h2")).toHaveText("Audit Log");
  await pg.locator("select[name=module]").selectOption("employees");
  await pg.locator("input[name=q]").fill("AU-001");
  await pg.locator("input[name=q]").press("Enter");
  const row = pg.locator(".au-row", { has: page.locator(".au-act[title=employee_updated]") });
  await expect(row).toHaveCount(1);
  await row.locator("summary").click();
  await expect(row.locator("tbody tr", { hasText: "ตำแหน่ง" })).toContainText("Clerk");
  await expect(row.locator("tbody tr", { hasText: "ตำแหน่ง" })).toContainText("Lead");
  await expect(row.locator("tbody tr", { hasText: "เบอร์โทร" })).toContainText("(เปลี่ยน)");
  await expect(pg).not.toContainText("02-000");
  await expect(pg.locator("[data-count]")).toHaveText("2 รายการ");
  await expect(pg.locator("a[data-export]")).toHaveAttribute("href", /module=employees.*q=AU-001/);
});
