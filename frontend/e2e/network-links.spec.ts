import { expect, test } from "./test";
import { login, prepare } from "./helpers";

/**
 * SPEC §23.6: open a switch → give it 24 ports → join an access point to port 5 → the port map, the plan's
 * highlight and the AP's route up → Excel → stop using the cable and put the port count back (later specs and
 * screenshots see the floor as it was). A phone-sized page reads the same tab.
 */
test("network links: port count, a cable, the route, the plan highlight, Excel, stop using it", async ({ page, browser }) => {
  test.skip(test.info().project.name !== "desktop", "the phone part sets its own size");
  await prepare(page);
  await login(page);
  const drawer = page.locator(".drawer");
  await page.locator(".asset-list [data-id]", { hasText: "Cisco Switch #1" }).click();
  await expect(drawer.locator("h2")).toHaveText("Cisco Switch #1");
  await drawer.locator('[data-tab="links"]').click();
  const tab = drawer.locator(".links-tab");
  await expect(tab).toContainText("ยังไม่ได้บันทึกสาย");

  await tab.locator("input[name=port_count]").fill("24");
  await tab.getByRole("button", { name: "ตั้งจำนวนพอร์ต" }).click();
  await expect(tab.locator(".lk-ports [data-port]")).toHaveCount(24);
  try {
    await tab.locator("[data-port='5']").click(); // a free port starts a cable on it
    const f = tab.locator("form.lk-form");
    await expect(f.locator("input[name=port]")).toHaveValue("5");
    await f.locator("input[name=peer]").fill("Aruba AP #2");
    await f.locator(".lk-hits [data-hit]").first().click();
    await f.locator("input[name=vlan]").fill("10");
    await f.getByRole("button", { name: "เพิ่มสาย" }).click();
    await expect(tab.locator("[data-port='5']")).toHaveAttribute("data-used", "true");
    await expect(tab.locator(".lk-list")).toContainText("Aruba AP #2");
    await expect(tab).toContainText("ใช้ 1 / 24");

    // the far end lights up on the plan, 3D and 2D
    const marked = await page.evaluate(() => (window as unknown as { __itopsScene?: { markedIds: string[] } }).__itopsScene?.markedIds.length ?? 0);
    expect(marked).toBe(1);
    await page.locator("#view-2d").click();
    await expect(page.locator(".p2-asset.linked")).toHaveCount(1);
    await page.locator("#view-3d").click();

    // the same port again is refused, saying what holds it
    await tab.getByRole("button", { name: "เพิ่มสาย" }).click();
    await f.locator("input[name=port]").fill("5");
    await f.locator("input[name=peer]").fill("Aruba AP #1");
    await f.locator(".lk-hits [data-hit]").first().click();
    await f.getByRole("button", { name: "เพิ่มสาย" }).click();
    await expect(tab.locator("[role=alert]")).toContainText("ต่ออยู่กับ Aruba AP #2");
    await f.getByRole("button", { name: "ยกเลิก" }).click();

    const xl = await page.request.get(await tab.locator("a.lk-xlsx").getAttribute("href") ?? "");
    expect(xl.status()).toBe(200);
    expect(xl.headers()["content-type"]).toContain("spreadsheetml");

    // the access point, on a phone: its route goes up through the switch's port 5
    await tab.locator(".lk-list [data-open]", { hasText: "Aruba AP #2" }).click();
    await expect(drawer.locator("h2")).toHaveText("Aruba AP #2");
    await expect(drawer.locator("[data-route]")).toContainText("Cisco Switch #1 พอร์ต 5");
    const hits = await (await page.request.get("/api/v1/search?q=" + encodeURIComponent("Aruba AP #2") + "&limit=1")).json() as { id: string }[];
    const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, storageState: await page.context().storageState() });
    await phone.goto(`/floors/1?asset=${hits[0]?.id ?? ""}`);
    const pd = phone.locator(".drawer");
    await expect(pd.locator("h2")).toHaveText("Aruba AP #2");
    await pd.locator('[data-tab="links"]').click();
    await expect(pd.locator("[data-route]")).toContainText("Cisco Switch #1 พอร์ต 5");
    const box = await pd.locator(".links-tab").boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390); // no sideways scroll
    await phone.screenshot({ path: test.info().outputPath("phone.png") });
    await phone.close();

    // stop using the cable (two clicks), from the access point's side
    const rm = drawer.locator(".lk-list [data-remove]");
    await rm.click();
    await rm.click();
    await expect(drawer.locator(".links-tab")).toContainText("ยังไม่ได้บันทึกสาย");
  } finally {
    // put the switch back as it was
    await page.locator(".asset-list [data-id]", { hasText: "Cisco Switch #1" }).click();
    await expect(drawer.locator("h2")).toHaveText("Cisco Switch #1");
    await drawer.locator('[data-tab="links"]').click();
    const t = drawer.locator(".links-tab");
    const left = t.locator(".lk-list [data-remove]");
    while (await left.count()) { await left.first().click(); await left.first().click(); await page.waitForTimeout(300); }
    await t.locator("input[name=port_count]").fill("0");
    await t.getByRole("button", { name: "ตั้งจำนวนพอร์ต" }).click();
    await expect(t.locator(".lk-ports")).toHaveCount(0);
  }
  await page.locator(".drawer button.x").click();
  await expect(page.locator(".p2-asset.linked")).toHaveCount(0);
});
