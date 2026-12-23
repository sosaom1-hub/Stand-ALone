import { expect, test } from "./test";
import { login, prepare } from "./helpers";

/** DI.3: dry-run a (synthetic) FM-IT-01-01, tick a review item, confirm; the same file can't go in twice. */
test("import: dry-run report → choose → confirm (backed up first) → refused the second time", async ({ page }) => {
  await prepare(page);
  await login(page, "/assets"); // nav-rail B: import opens from the register
  await page.locator("#import-btn").click();
  await expect(page).toHaveURL(/\/import$/);
  const imp = page.locator(".import-page");
  await imp.locator("#import-file").setInputFiles("e2e/fixtures/fm-it-sample.xlsx");
  await expect(imp.locator("[data-total=create] b")).not.toHaveText("0");
  await expect(imp).toContainText("USER Matrix");
  await expect(imp.locator("#import-report")).toHaveAttribute("href", /format=xlsx$/);
  const report = await page.request.get((await imp.locator("#import-report").getAttribute("href")) ?? "");
  expect(report.headers()["content-type"]).toContain("spreadsheetml");

  await imp.locator("tr[data-key=NOSITE1] input[type=checkbox]").check();
  await expect(imp).toHaveScreenshot("import-dry-run.png", { mask: [imp.locator(".import-body > p.note").first()] });
  await imp.locator("#import-commit").click();
  await imp.locator("#import-commit").click(); // confirm
  const result = imp.locator(".import-result");
  await expect(result).toContainText("นำเข้าแล้ว");
  await expect(result).toContainText("pre-import-");

  // the very same file again is refused
  await imp.locator("#import-file").setInputFiles("e2e/fixtures/fm-it-sample.xlsx");
  await expect(imp.locator("[role=alert]")).toContainText("นำเข้าไปแล้ว");
});
