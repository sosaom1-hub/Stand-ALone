import { expect, test } from "./test";
import { login, prepare } from "./helpers";

/**
 * Task 14b through the UI: add a check, run it once, see status + uptime, start a maintenance window,
 * see it on the 2D plan; then undo everything (cancel the window, delete the check).
 * The only probe is one TCP connection to a closed port on this machine.
 */
test("checks, run now, uptime, maintenance window and the 2D status mark", async ({ page }) => {
  await prepare(page);
  await login(page);
  await page.locator(".asset-list [data-id]", { hasText: "Aruba AP #2" }).click();
  const drawer = page.locator(".drawer");
  await expect(drawer.locator("h2")).toHaveText("Aruba AP #2");
  await drawer.locator('[data-tab="monitor"]').click();
  await expect(drawer.locator(".mon-tab")).toContainText("ยังไม่ได้ตั้งการตรวจ");

  await drawer.locator("#check-add").click();
  const f = drawer.locator("form.check-form");
  await f.locator("[name=kind]").selectOption("tcp");
  await f.locator("[name=target]").fill("127.0.0.1");
  await f.locator("[name=port]").fill("9");
  await f.locator("[name=fail_threshold]").fill("1");
  await f.locator("[name=interval_s]").fill("300");
  await f.getByRole("button", { name: "เพิ่มการตรวจ" }).click();
  const chk = drawer.locator(".chk", { hasText: "TCP 127.0.0.1:9" });
  await expect(chk).toContainText("ทุก 300 วิ");

  try {
    await chk.locator("[data-act=run]").click();
    await expect(chk.locator(".chk-result")).toContainText("✗");
    await expect(drawer.locator("[data-uptime]")).toContainText("0.0%");
    await expect(drawer.locator(".hchart .bar.down")).toHaveCount(1);
    await expect(page.locator('.asset-list [data-id] .sdot.down')).toHaveCount(1);

    // planned work: the status turns to maintenance and the open alert stays as it was
    await drawer.locator("form.mw-form [name=reason]").fill("ทดสอบ E2E");
    await drawer.locator("form.mw-form button[type=submit]").click();
    await expect(drawer.locator("[data-window]")).toContainText("ทดสอบ E2E");
    await expect(page.locator(".asset-list .sdot.maintenance")).toHaveCount(1);

    await page.locator("#view-2d").click();
    await expect(page.locator(".p2-st.maintenance")).toHaveCount(1);
    await page.locator("#view-3d").click();
  } finally {
    // clean up through the UI
    const cancel = drawer.locator("[data-window] [data-act=cancel-window]");
    if (await cancel.count()) await cancel.click();
    await expect(drawer.locator("[data-window]")).toHaveCount(0);
    const del = chk.locator("[data-act=delete]");
    await del.click();
    await del.click();
    await expect(drawer.locator(".chk")).toHaveCount(0);
  }
  await expect(page.locator(".asset-list .sdot")).toHaveCount(0);
});
