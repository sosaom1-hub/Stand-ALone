import { expect, test } from "./test";
import { login, prepare } from "./helpers";

/**
 * Task 14: a device that stops answering shows as down on the plan and opens an alert people can acknowledge.
 * Uses one TCP probe to a closed port on this machine (no network scan), and removes the check afterwards,
 * which closes the alert by itself.
 */
test("a down device: red dot, drawer status, alert badge, acknowledge; removing the check closes it", async ({ page }) => {
  await prepare(page);
  await login(page);
  const me = await (await page.request.get("/api/v1/auth/me")).json() as { csrf_token: string };
  const h = { "X-CSRF-Token": me.csrf_token };
  const ap = page.locator(".asset-list [data-id]", { hasText: "Aruba AP #1" });
  const id = await ap.getAttribute("data-id");
  const c = await (await page.request.post(`/api/v1/assets/${id}/checks`, { headers: h,
    data: { kind: "tcp", target: "127.0.0.1", port: 9, fail_threshold: 1, interval_s: 300 } })).json() as { id: string; version: number };
  const run = await page.request.post(`/api/v1/checks/${c.id}/run`, { headers: h });
  expect(run.ok()).toBeTruthy();

  try {
    await page.reload(); // the shell asks for status on load (then every 30 s)
    await expect(ap.locator(".sdot.down")).toBeVisible();
    const tab = page.locator("#tab-alerts");
    await expect(tab.locator(".nbadge")).toHaveText("1");
    await expect(tab).toHaveAttribute("aria-label", "แจ้งเตือน (เปิดอยู่ 1)");

    await ap.click();
    await expect(page.locator(".drawer [data-status]")).toContainText("ล่ม");

    await tab.click();
    const card = page.locator(".al", { hasText: "Aruba AP #1 ไม่ตอบสนอง" });
    await expect(card).toBeVisible();
    await card.locator("[data-act=ack]").click();
    await expect(card).toContainText("รับทราบโดย E2E Tester");
    await expect(tab.locator(".nbadge")).toBeHidden();
  } finally {
    const del = await page.request.delete(`/api/v1/checks/${c.id}`, { headers: h, data: { version: c.version } });
    expect(del.status()).toBe(204);
  }
  const left = await (await page.request.get(`/api/v1/alerts?asset_id=${id}`)).json() as { state: string; resolved_by_name: string | null }[];
  expect(left.every((a) => a.state === "resolved" && a.resolved_by_name === null)).toBe(true); // closed by itself
});
