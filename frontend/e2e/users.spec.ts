import { expect, test } from "./test";
import { E2E_PASSWORD, prepare, settle } from "./helpers";

test("Admin creates a user, who must change the temporary password; an Operator can't manage users", async ({ page }) => {
  await prepare(page);
  await page.goto("/");
  await page.locator("input[name=username]").fill("e2e");
  await page.locator("input[name=password]").fill(E2E_PASSWORD);
  await page.locator("button[type=submit]").click();
  await expect(page.locator(".asset-list [data-id]").first()).toBeVisible();

  await page.locator("#side-rail .rail-fold").click(); // nav B: the ระบบ group starts folded
  await page.locator("#users-btn").click();
  await expect(page).toHaveURL(/\/users$/);
  const usersPage = page.locator(".users-page");
  await expect(usersPage.locator("tr[data-username=e2e]")).toBeVisible();

  await page.locator("#user-add").click();
  await page.locator("input[name=username]").fill("operator1");
  await page.locator("input[name=display_name]").fill("พนักงาน ทดสอบ");
  await page.locator("select[name=role]").selectOption("it_operator");
  await page.getByRole("button", { name: "สร้างผู้ใช้" }).click();
  const secret = page.locator(".temp-pass code");
  await expect(secret).toBeVisible();
  const temp = (await secret.textContent()) ?? "";
  expect(temp.length).toBeGreaterThanOrEqual(12);
  await expect(usersPage.locator("tr[data-username=operator1]")).toContainText("IT Operator");
  await settle(page, 300);
  await expect(usersPage).toHaveScreenshot("users-page.png", { mask: [secret, usersPage.locator("td.num"), usersPage.locator(".tag.live")] });

  // the new person signs in with the temporary password and is asked to change it
  await page.locator("[aria-label='ปิดหน้าผู้ใช้']").click();
  await expect(page).toHaveURL(/\/dashboard$/); // UX.24: X goes back to where the user came from (home)
  await page.locator("#user-menu-btn").click(); // account menu
  await page.locator("#logout").click();
  await page.locator("input[name=username]").fill("operator1");
  await page.locator("input[name=password]").fill(temp);
  await page.locator("button[type=submit]").click();
  await expect(page.locator("h1")).toContainText("ตั้งรหัสผ่านใหม่");
  // UX.56: the temporary password typed a moment ago is not asked again; the eye shows what is typed
  const change = page.locator("form#change-password");
  await expect(change.locator("input[name=current]")).toHaveCount(0);
  await change.locator("input[name=next]").fill("Operator-New-2026!");
  await change.locator("[data-act=reveal]").click();
  await expect(change.locator("input[name=next]")).toHaveAttribute("type", "text");
  await change.locator("input[name=confirm]").fill("Operator-New-2026!");
  await change.locator("button[type=submit]").click();
  await expect(change).toHaveCount(0); // the server took the temporary password: the app opens

  // the API refuses user management to anyone without user.manage
  const me = await (await page.request.get("/api/v1/auth/me")).json() as { csrf_token: string; permissions: string[] };
  expect(me.permissions).not.toContain("user.manage");
  expect((await page.request.get("/api/v1/users")).status()).toBe(403);
});
