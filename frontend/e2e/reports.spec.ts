import { type Page, expect, test } from "./test";
import { login, prepare } from "./helpers";

/** bytes of a report as the browser gets them (no Node APIs in the e2e typecheck) */
async function bytes(page: Page, path: string): Promise<{ head: number[]; text: string }> {
  return page.evaluate(async (u) => {
    const buf = new Uint8Array(await (await fetch(u)).arrayBuffer());
    return { head: Array.from(buf.slice(0, 3)), text: new TextDecoder().decode(buf) };
  }, path);
}

/** SPEC §16.9: reports download as real files; the table exports what it shows. */
test("download reports from the reports page and from the filtered table", async ({ page }) => {
  await prepare(page);
  await login(page);
  await page.locator("#reports-btn").click();
  await expect(page).toHaveURL(/\/reports$/);
  const cards = page.locator("[data-report]");
  await expect(cards).toHaveCount(18); // seven reports + the whole database (Admin) + eight Software reports (§36.4) + SIM & internet cost (§47) + client security (§52)

  // CSV: UTF-8 with BOM, Thai header
  const csv = page.locator('[data-report="by_location"]');
  await csv.locator("[data-format=csv]").click();
  const [csvFile] = await Promise.all([page.waitForEvent("download"), csv.locator("[data-act=download]").click()]);
  expect(csvFile.suggestedFilename()).toMatch(/^itops-by_location-\d{8}-\d{4}\.csv$/);
  const c = await bytes(page, "/api/v1/reports/by_location?format=csv");
  expect(c.head).toEqual([0xef, 0xbb, 0xbf]); // UTF-8 BOM so Excel reads Thai
  expect(c.text).toContain("ชั้น,ห้อง,ประเภท,จำนวน");
  await expect(csv.locator(".rp-done")).toContainText("ดาวน์โหลด");

  // Excel from a filtered table: the file name says it is the register
  await page.locator("#dashboard-btn").click();
  const dash = page.locator(".assets-page");
  await dash.locator("#assets-q").fill("Aruba");
  await expect(page).toHaveURL(/q=Aruba/);
  const [xlsx] = await Promise.all([page.waitForEvent("download"), dash.locator("#assets-export").click()]);
  expect(xlsx.suggestedFilename()).toMatch(/^itops-assets-\d{8}-\d{4}\.xlsx$/);
  const x = await bytes(page, "/api/v1/reports/assets?format=xlsx&q=Aruba");
  expect(x.head.slice(0, 2)).toEqual([0x50, 0x4b]); // "PK": an .xlsx is a zip

  // Admin: the whole database in one Excel file (every asset, every log)
  await page.locator("#reports-btn").click();
  // PDF (P6.9): Thai, from the same card
  const status = page.locator('[data-report="by_status"]');
  await status.locator("[data-format=pdf]").click();
  const [pdfFile] = await Promise.all([page.waitForEvent("download"), status.locator("[data-act=download]").click()]);
  expect(pdfFile.suggestedFilename()).toMatch(/^itops-by_status-\d{8}-\d{4}\.pdf$/);
  const pdf = await bytes(page, "/api/v1/reports/by_status?format=pdf");
  expect(pdf.text.startsWith("%PDF")).toBe(true);
  const full = page.locator('[data-report="full"]');
  const [fullFile] = await Promise.all([page.waitForEvent("download"), full.locator("[data-act=download]").click()]);
  expect(fullFile.suggestedFilename()).toMatch(/^itops-full-\d{8}-\d{4}\.xlsx$/);
  const f = await bytes(page, "/api/v1/reports/full?format=xlsx");
  expect(f.head.slice(0, 2)).toEqual([0x50, 0x4b]);
  await expect(full.locator(".rp-done")).toContainText("ดาวน์โหลด");
});
