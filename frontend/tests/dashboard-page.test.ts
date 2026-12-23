import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Summary } from "../src/api/dashboard";
import type { User } from "../src/api/auth";
import { EMPTY, apiQuery } from "../src/lib/table-query";
import { PAGE_SIZE } from "../src/pages/assets";
import { createDashboardPage, kpiFilters } from "../src/pages/dashboard";
import { PERMS, type Route, flush, server } from "./helpers";

const user: User = { id: "u1", username: "u", display_name: "U", email: null, role: "it_support", is_active: true,
  must_change_password: false, last_login_at: null, permissions: PERMS["it_support"] ?? [] };
const zero = { total: 0, ok: 0, warn: 0, down: 0, nodata: 0, maintenance: 0, unmonitored: 0 };
const SUMMARY: Summary = {
  generated_at: "2026-11-11T07:32:05Z", data_updated_at: "2026-11-11T07:30:01Z", monitor_heartbeat_at: null,
  totals: { assets: 40, ok: 20, warn: 2, down: 3, nodata: 1, maintenance: 1, unmonitored: 13, open_alerts: 4, warranty_90d: 5, not_asset: 6 },
  by_type: [{ ...zero, type: "pc", name: "คอมพิวเตอร์", total: 40, ok: 20 }],
  by_floor: [{ ...zero, floor_id: "f1", level: 1, name: "ชั้น 1", total: 30, ok: 18, down: 3, waiting: 2 },
    { ...zero, floor_id: "f2", level: 2, name: "ชั้น 2", waiting: 0 }],
  by_is_asset: { true: 34, false: 6 }, by_lifecycle: { in_use: 40 },
  open_alerts: [{ id: "x1", asset_id: "a9", asset_name: "Core <SW>", severity: "down", title: "Core <SW> ไม่ตอบสนอง", state: "open", opened_at: "2026-11-11T07:00:00Z" }],
  recent_changes: [{ at: "2026-11-11T07:30:01Z", kind: "updated", asset_id: "a1", asset_name: "PC บัญชี", user_name: "สมชาย" }],
};
const BASE: Route[] = [
  ["GET", "/dashboard/summary", 200, SUMMARY],
  ["GET", "/asset-types", 200, []], ["GET", "/buildings", 200, []], ["GET", "/departments", 200, []],
  ["GET", "/assets?" + apiQuery(EMPTY, PAGE_SIZE), 200, { items: [], total: 0, page: 1, page_size: PAGE_SIZE }],
];

async function mount(routes: Route[] = []) {
  history.replaceState(null, "", "/dashboard");
  const calls = server([...BASE, ...routes]);
  const o = { onOpenFloor: vi.fn(), onOpenAsset: vi.fn(), onShowOnFloor: vi.fn(), onClose: vi.fn() };
  const page = createDashboardPage({ user, ...o });
  document.body.append(page.el);
  await page.refresh();
  await flush(6);
  return { page, calls, el: page.el, ...o };
}
const kpi = (el: HTMLElement, k: string) => el.querySelector<HTMLButtonElement>(`[data-kpi="${k}"]`)!;

beforeEach(() => localStorage.clear());
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); document.body.replaceChildren(); history.replaceState(null, "", "/"); });

describe("dashboard", () => {
  it("says when the data is from (Thai date, seconds) and whether the checker runs", async () => {
    const { el } = await mount();
    expect(el.querySelector("[data-asof]")?.textContent).toBe("ข้อมูล ณ 11 พ.ย. 2569 · 14:30:01");
    expect(el.querySelector("[data-monitor]")?.textContent).toContain("ตัวตรวจไม่ทำงาน");
    expect((el.querySelector("[data-monitor]") as HTMLElement).title).toContain("อาจไม่ใช่สถานะล่าสุด"); // UX.26: says what it means and who fixes it
  });

  it("shows the KPI numbers from the summary", async () => {
    const { el } = await mount();
    const read = (k: string) => kpi(el, k).querySelector("b")?.textContent;
    expect([read("all"), read("ok"), read("down"), read("warn"), read("alerts"), read("warranty"), read("not_asset")])
      .toEqual(["40", "20", "3", "2", "4", "5", "6"]);
  });

  it("each KPI card has its own colour", async () => {
    const { el } = await mount();
    const tones = [...el.querySelectorAll<HTMLElement>("[data-kpi]")].map((b) => b.dataset["tone"]);
    expect(tones).toEqual(["accent", "ok", "down", "warn", "orange", "violet", "teal"]);
  });

  it("dims KPI cards that read zero so the non-zero ones stand out", async () => {
    const quiet = { ...SUMMARY, totals: { ...SUMMARY.totals, down: 0, open_alerts: 0 } };
    const { el } = await mount([["GET", "/dashboard/summary", 200, quiet]]);
    expect(kpi(el, "down").classList.contains("zero")).toBe(true);
    expect(kpi(el, "alerts").classList.contains("zero")).toBe(true);
    expect(kpi(el, "ok").classList.contains("zero")).toBe(false);
    expect(kpi(el, "down").querySelector("b")?.textContent).toBe("0"); // still says the number
  });

  it("with nothing monitored, the status chart says what to do instead of a grey ring", async () => {
    const t = SUMMARY.totals;
    const none = { ...SUMMARY, totals: { ...t, ok: 0, warn: 0, down: 0, nodata: 0, maintenance: 0, unmonitored: t.assets } };
    const { el } = await mount([["GET", "/dashboard/summary", 200, none]]);
    const fig = [...el.querySelectorAll<HTMLElement>(".charts figure")].find((f) => f.querySelector("figcaption")?.textContent === "สถานะรวม")!;
    expect(fig.querySelector("svg.donut")).toBeNull();
    expect(fig.textContent).toContain("ยังไม่ได้ตั้ง monitor");
    expect(fig.textContent).toContain("อุปกรณ์ 40 ชิ้น");
    expect(fig.textContent).toContain("“การตรวจ”");
  });

  it("with some devices monitored, the status chart stays a donut", async () => {
    const { el } = await mount();
    const fig = [...el.querySelectorAll<HTMLElement>(".charts figure")].find((f) => f.querySelector("figcaption")?.textContent === "สถานะรวม")!;
    expect(fig.querySelector("svg.donut")).not.toBeNull();
    expect(fig.querySelector(".nomon")).toBeNull();
  });

  it("the type chart lists the biggest type first; floors keep their level order", async () => {
    const s = { ...SUMMARY,
      by_type: [{ ...zero, type: "sw", name: "สวิตช์", total: 2, ok: 2 }, { ...zero, type: "pc", name: "คอมพิวเตอร์", total: 9, ok: 9 }],
      by_floor: [{ ...zero, floor_id: "f1", level: 1, name: "ชั้น 1", total: 1, ok: 1, waiting: 0 },
        { ...zero, floor_id: "f2", level: 2, name: "ชั้น 2", total: 10, ok: 10, waiting: 0 }] };
    const { el } = await mount([["GET", "/dashboard/summary", 200, s]]);
    const rows = (title: string) => [...[...el.querySelectorAll<HTMLElement>(".charts figure")]
      .find((f) => f.querySelector("figcaption")?.textContent === title)!.querySelectorAll<HTMLElement>("[data-row]")].map((r) => r.dataset["row"]);
    expect(rows("ตามประเภท")).toEqual(["pc", "sw"]);
    expect(rows("ตามชั้น")).toEqual(["f1", "f2"]);
  });

  it("a KPI filters the table below and shows that it is on", async () => {
    const f = { ...EMPTY, is_asset: "false" };
    const { el, calls } = await mount([["GET", "/assets?" + apiQuery(f, PAGE_SIZE), 200, { items: [], total: 6, page: 1, page_size: PAGE_SIZE }]]);
    kpi(el, "not_asset").click();
    await flush(4);
    expect(calls.some((c) => c.path === "/assets?" + apiQuery(f, PAGE_SIZE))).toBe(true);
    expect(location.search).toBe("?is_asset=false");
    expect(kpi(el, "not_asset").getAttribute("aria-pressed")).toBe("true");
    expect(kpi(el, "all").getAttribute("aria-pressed")).toBe("false");
  });

  it("warranty KPI means 'expires within 90 days' exactly", () => {
    const f = kpiFilters("warranty", new Date("2026-11-11T07:00:00Z"));
    expect(f).toEqual({ warranty_after: "2026-11-11", warranty_before: "2027-02-10" });
  });


  it("recent alerts and changes are text and open the device", async () => {
    const { el, onOpenAsset } = await mount();
    const a = el.querySelector<HTMLButtonElement>("[data-recent-alert=x1]")!;
    expect(a.textContent).toContain("Core <SW> ไม่ตอบสนอง");
    expect(a.querySelector("b")?.children.length ?? 0).toBe(0);
    a.click();
    expect(onOpenAsset).toHaveBeenCalledWith("a9");
    expect(el.querySelector("[data-recent-change]")?.textContent).toContain("สมชาย");
  });

  it("refreshes every 30 s while visible", async () => {
    const { calls, page } = await mount();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await page.refresh(); // schedules the next round on the fake clock
    const before = calls.filter((c) => c.path === "/dashboard/summary").length;
    vi.advanceTimersByTime(30_000);
    vi.useRealTimers();
    await flush(4);
    expect(calls.filter((c) => c.path === "/dashboard/summary").length).toBe(before + 1);
  });

  it("shows four charts; picking a part filters the table", async () => {
    const f = { ...EMPTY, type: "pc", status: "ok" };
    const { el, calls } = await mount([["GET", "/assets?" + apiQuery(f, PAGE_SIZE), 200, { items: [], total: 20, page: 1, page_size: PAGE_SIZE }]]);
    expect([...el.querySelectorAll(".charts figcaption")].map((x) => x.textContent))
      .toEqual(["สถานะรวม", "สถานะทรัพย์สิน", "ตามชั้น", "ตามประเภท"]);
    el.querySelector<HTMLElement>('.charts [data-row="pc"] .seg[data-seg="ok"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flush(4);
    expect(calls.some((c) => c.path === "/assets?" + apiQuery(f, PAGE_SIZE))).toBe(true);
    expect(location.search).toBe("?type=pc&status=ok");
  });


});
