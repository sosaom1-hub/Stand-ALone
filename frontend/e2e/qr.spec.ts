import { expect, test } from "./test";
import { login, prepare } from "./helpers";

/** Task 17 (SPEC §13 "ค้นหา/QR พาไปอุปกรณ์ถูกจุด"): a label's QR opens the device on a phone, then on the plan. */
test("a QR address opens the device page, and its button opens the device on the plan", async ({ page }) => {
  test.skip(test.info().project.name === "laptop", "phone and desktop are enough");
  await prepare(page);
  await login(page);
  const b = await (await page.request.get("/api/v1/buildings")).json() as { floors: { id: string; level: number }[] }[];
  const fid = b.flatMap((x) => x.floors).find((f) => f.level === 1)?.id ?? "";
  const fl = await (await page.request.get(`/api/v1/floors/${fid}`)).json() as { assets: { asset: { id: string; name: string } }[] };
  const sw = fl.assets.find((a) => a.asset.name === "Cisco Switch #1")?.asset;
  expect(sw).toBeTruthy();

  await page.goto(`/a/${sw?.id ?? ""}`); // what the QR holds when a device has no asset code yet
  const card = page.locator(".asset-mobile");
  await expect(card.locator("h1")).toHaveText("Cisco Switch #1");
  await expect(card).toContainText("ห้องระบบไฟ"); // the rack's room
  await expect(page.locator(".scene canvas")).toHaveCount(0); // no 3D on this page
  await card.locator("#am-open").click();
  await expect(page).toHaveURL(/\/floors\/1\?asset=/);
  await expect(page.locator(".drawer h2")).toHaveText("Cisco Switch #1");

  await page.goto("/a/NO-SUCH-CODE");
  await expect(page.locator(".asset-mobile [role=alert]")).toContainText("ไม่พบอุปกรณ์");
});

test("editors print QR labels for the selected rows as one PDF", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "one size is enough");
  await prepare(page);
  await login(page, "/dashboard");
  const tbl = page.locator(".assets-page");
  await tbl.locator("tbody tr td.sel input").first().check();
  await tbl.locator("tbody tr td.sel input").nth(1).check();
  const [file] = await Promise.all([page.waitForEvent("download"), page.locator("#bulk-labels").click()]);
  expect(file.suggestedFilename()).toMatch(/^itops-labels-\d{8}-\d{4}\.pdf$/);
  const head = await page.evaluate(async () => {
    const ids = [...document.querySelectorAll<HTMLElement>(".assets-page tbody tr[data-id]")].slice(0, 2).map((r) => r.dataset["id"]);
    const r = await fetch(`/api/v1/labels?ids=${ids.join(",")}`);
    return new TextDecoder().decode((await r.arrayBuffer()).slice(0, 4));
  });
  expect(head).toBe("%PDF");
});
