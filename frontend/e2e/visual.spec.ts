import { expect, test } from "./test";
import type { Page } from "@playwright/test";
import { login, prepare, settle } from "./helpers";

const c = (ok: number, warn: number, down: number, maintenance: number, nodata: number, unmonitored: number) =>
  ({ ok, warn, down, maintenance, nodata, unmonitored, total: ok + warn + down + maintenance + nodata + unmonitored });
const SUMMARY = {
  generated_at: "2026-11-11T07:32:05Z", data_updated_at: "2026-11-11T07:30:01Z", monitor_heartbeat_at: "2026-11-11T07:31:50Z",
  totals: { assets: 142, ok: 61, warn: 4, down: 3, maintenance: 2, nodata: 5, unmonitored: 67, open_alerts: 5, warranty_90d: 9, not_asset: 18 },
  by_type: [
    { type: "pc", name: "คอมพิวเตอร์ (PC)", ...c(30, 1, 1, 0, 2, 24) }, { type: "printer", name: "เครื่องพิมพ์", ...c(8, 1, 0, 0, 1, 12) },
    { type: "access_point", name: "Access Point", ...c(9, 1, 1, 1, 0, 0) }, { type: "switch", name: "สวิตช์", ...c(7, 0, 1, 0, 0, 0) },
    { type: "monitor", name: "จอภาพ", ...c(0, 0, 0, 0, 0, 22) }, { type: "cctv", name: "กล้องวงจรปิด", ...c(5, 1, 0, 1, 1, 0) },
    { type: "ups", name: "เครื่องสำรองไฟ (UPS)", ...c(2, 0, 0, 0, 1, 3) }, { type: "server", name: "เซิร์ฟเวอร์", ...c(0, 0, 0, 0, 0, 6) }],
  by_floor: [1, 2, 3, 4, 5].map((l, i) => ({ floor_id: `fx${l}`, level: l, name: `ชั้น ${l}`, waiting: i === 2 ? 4 : 0,
    ...[c(20, 1, 1, 0, 1, 12), c(14, 1, 1, 1, 2, 15), c(12, 1, 0, 0, 1, 18), c(9, 1, 1, 1, 1, 12), c(6, 0, 0, 0, 0, 10)][i] })),
  by_is_asset: { true: 124, false: 18 }, by_lifecycle: { in_use: 130, spare: 8, in_repair: 4 },
  open_alerts: [], recent_changes: [],
};

// Baselines of the main screens. Regenerate after an intended design change:
//   npm run test:e2e -- --update-snapshots=all
for (const theme of ["dark", "light"] as const) {
  const MA_ROUND = {
  id: "00000000-0000-4000-8000-000000000025", period: "2026-11-01", window_start: "2026-11-17", window_end: "2026-11-30",
  status: "closed", state: "closed", operator_name: "", opened_at: "2026-11-17T00:00:00Z", auto: true,
  closed_at: "2026-11-30T10:00:00Z", devices: 96, units: 24, units_checked: 24, failed: 0,
};

test.describe(`${theme} theme @visual`, () => {
    test.beforeEach(async ({ page }) => {
      await prepare(page, theme);
      // who else is online depends on what the other specs did: always just the e2e user, on this page
      await page.route("**/api/v1/presence", (r) => r.fulfill({ json: [{ user_id: "e2e", display_name: "E2E Tester",
        role: "admin", state: "active", view: "floor", floor_id: null, floor_name: null, last_seen_at: "2026-11-11T07:00:00Z" }] }));
      // devices waiting for a spot (arrange panel) depend on what the import specs left behind: a fixed pair
      await page.route(/\/api\/v1\/assets\?placed=false/, (r) => r.fulfill({ json: { page: 1, page_size: 200, total: 2, items: [
        { id: "v1", name: "HP EliteDesk 800", type_code: "pc", asset_code: "IT2201-02-0002", ip_address: null, start_floor: 1 },
        { id: "v2", name: "Fujifilm Apeos C3070", type_code: "printer", asset_code: null, ip_address: "192.168.2.253", start_floor: null }] } }));
    });

    test(`login ${theme}`, async ({ page }) => {
      await page.goto("/floors/1");
      await expect(page.locator("input[name=username]")).toBeVisible();
      await expect(page).toHaveScreenshot(`login-${theme}.png`);
    });

    test(`3d + drawer ${theme}`, async ({ page }) => {
      await login(page);
      await settle(page);
      await expect(page).toHaveScreenshot(`3d-${theme}.png`);
      await page.locator(".asset-list [data-id]", { hasText: "ตู้ Rack 9U" }).click();
      await settle(page);
      await expect(page).toHaveScreenshot(`3d-drawer-${theme}.png`);
    });

    test(`edit modes ${theme}`, async ({ page }) => {
      await login(page);
      await page.locator("#edit-mode").click();
      await settle(page, 800);
      await expect(page).toHaveScreenshot(`3d-edit-${theme}.png`);
      await page.locator("#view-2d").click();
      await page.locator('svg.plan2d [data-k=room]').first().click();
      await expect(page.locator("#room-name")).toBeVisible();
      await expect(page).toHaveScreenshot(`2d-edit-${theme}.png`);
    });

    /** every card and list on the home page from fixed data: other specs' rows must not change its height */
    async function mockHome(page: Page, devices: unknown[] = []): Promise<void> {
      // fixed numbers: the picture checks layout and colour, not what other specs left in the database
      await page.route("**/api/v1/dashboard/summary", (r) => r.fulfill({ json: SUMMARY }));
      // the agent card depends on devices other specs enrol; an empty list keeps it hidden (HB.3)
      await page.route("**/api/v1/agent/devices", (r) => r.fulfill({ json: devices }));
      await page.route(/\/api\/v1\/assets\?/, (r) => r.fulfill({ json: { items: [], total: 0, page: 1, page_size: 50 } }));
      // the MA card (SPEC §25): one closed round, whatever ma.spec left behind and whatever today is
      await page.route("**/api/v1/ma/rounds", (r) => r.fulfill({ json: [MA_ROUND] }));
      // the mailbox card (SPEC §42.5) hides while nobody waits, whatever org-mail.spec left behind
      await page.route("**/api/v1/org/summary", (r) => r.fulfill({ json: { revision: null, mail_to_close: 0 } }));
      // the other home cards hide on empty data; the hosts panel shows its empty state
      await page.route("**/api/v1/licenses/summary", (r) => r.fulfill({ json: { total: 0, seats_total: 0, seats_used: 0, full: 0,
        expiring_30: 0, expiring_90: 0, expired: 0, yearly_cost: "0" } }));
      await page.route("**/api/v1/tracks/summary", (r) => r.fulfill({ json: { open: 0, due_soon: 0, overdue: 0, warranty: 0 } }));
      await page.route(/\/api\/v1\/people-cases\?/, (r) => r.fulfill({ json: { items: [], total: 0, page: 1, page_size: 50 } }));
      await page.route("**/api/v1/server-room-checks/rooms", (r) => r.fulfill({ json: [] }));
      await page.route(/\/api\/v1\/hosts\/summary\?/, (r) => r.fulfill({ json: [] }));
    }

    test(`agent card ${theme}`, async ({ page }) => {
      test.skip(test.info().project.name !== "desktop", "one card, one size");
      // HB.3: one PC online, one with an agent problem -> "1/2 เครื่อง · agent มีปัญหา 1" in the problem colour
      const pc = (n: number, state: string) => ({ id: `00000000-0000-4000-8000-00000000005${n}`, hostname: `PC-TEST-0${n}`,
        serial: `SN-TEST-0${n}`, site_id: "s1", asset_id: null, match_state: "unmatched", enrolled_at: "2026-12-01T03:00:00Z",
        last_seen_at: "2026-12-16T03:00:00Z", revoked_at: null, state, heartbeat_at: "2026-12-16T03:00:00Z" });
      await mockHome(page, [pc(1, "online"), pc(2, "agent_problem")]);
      await login(page, "/");
      const card = page.locator("[data-agent-card]");
      await expect(card).toBeVisible();
      await expect(card).toHaveScreenshot(`agent-card-${theme}.png`);
    });

    test(`dashboard ${theme}`, async ({ page }) => {
      await mockHome(page);
      await login(page, "/");
      const dash = page.locator(".assets-page");
      await expect(dash.locator(".charts figure").first()).toBeVisible();
      await page.mouse.move(0, 0); // no chart tooltip in the picture
      await settle(page, 600); // charts animate in once
      // times and the newest-changes list depend on when the other specs ran
      await expect(page).toHaveScreenshot(`dashboard-${theme}.png`, { fullPage: true,
        mask: [dash.locator("[data-asof]"), dash.locator(".recent"), dash.locator('td[data-col="updated"]')] });
    });

    test(`ma ${theme}`, async ({ page }) => {
      // the MA page (SPEC §25.11) on a made-up round: the head, the steps, units with a failed check, one opened
      const vp = page.viewportSize();
      await page.setViewportSize({ width: vp?.width ?? 1440, height: 2400 }); // the whole section in one frame
      await login(page, "/reports#ma"); // its own tab (Q19): nothing else on the page moves it
      const ma = page.locator("section.ma");
      await expect(ma.locator("[data-round]")).toBeVisible();
      await ma.locator(".k-seg-opt", { hasText: "มีข้อต้องแก้" }).click();
      await ma.locator("[data-unit='g-IT'] .ma-row-main").click();
      await ma.scrollIntoViewIfNeeded();
      await page.mouse.move(0, 0);
      // UX.4: every pass/fail chip stays on one line (a 2-line "ไม่ ผ่าน" was 40 px tall)
      for (const box of await ma.locator(".ma-tog").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(box).toBeLessThanOrEqual(28);
      await expect(ma).toHaveScreenshot(`ma-${theme}.png`, { mask: [ma.locator(".ma-stat").first()] });
    });

    test(`2d ${theme}`, async ({ page }) => {
      await login(page);
      await page.locator("#view-2d").click();
      await expect(page.locator("svg.plan2d [data-k=room]").first()).toBeVisible();
      await expect(page).toHaveScreenshot(`2d-${theme}.png`);
    });
  });
}
