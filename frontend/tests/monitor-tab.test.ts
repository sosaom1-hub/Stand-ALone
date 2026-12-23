import { afterEach, describe, expect, it, vi } from "vitest";
import type { Check, Metrics } from "../src/api/monitor";
import { createMonitorTab } from "../src/ui/monitor-tab";
import { AP } from "./fixtures";
import { type Route, flush, server } from "./helpers";

const CHECK: Check = { id: "c1", asset_id: "ap1", kind: "icmp", target: "192.0.2.21", port: null, path: null, interval_s: 60,
  timeout_ms: 2000, fail_threshold: 3, warn_latency_ms: 200, enabled: true, version: 2 };
const M = (hours: number, pct: number | null): Metrics => ({ hours, samples: pct === null ? 0 : 100, ok_samples: pct ?? 0, uptime_pct: pct, points: [] });
const BASE: Route[] = [
  ["GET", "/assets/ap1/checks", 200, [CHECK]],
  ["GET", "/assets/ap1/metrics?hours=24", 200, M(24, 99.5)],
  ["GET", "/assets/ap1/metrics?hours=168", 200, M(168, 97)],
  ["GET", "/maintenance-windows?active=true", 200, [
    { id: "w1", asset_id: "ap1", floor_id: null, starts_at: "2026-11-11T02:00:00Z", ends_at: "2026-11-11T04:00:00Z", reason: "ย้ายตู้ <b>",
      created_at: "2026-11-11T01:00:00Z", created_by_name: "สมชาย", cancelled_at: null },
    { id: "w2", asset_id: "other", floor_id: null, starts_at: "2026-11-11T02:00:00Z", ends_at: "2026-11-11T04:00:00Z", reason: "ไม่ใช่ของเรา",
      created_at: "2026-11-11T01:00:00Z", created_by_name: null, cancelled_at: null }]],
];

async function mount(canConfig = true, routes: Route[] = []) {
  const calls = server([...BASE, ...routes]);
  const onChanged = vi.fn();
  const el = createMonitorTab({ asset: AP, canConfig, onChanged });
  document.body.append(el);
  await flush(6);
  return { el, calls, onChanged };
}
const check = (el: HTMLElement) => el.querySelector<HTMLElement>('[data-check="c1"]')!;

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

describe("monitoring tab", () => {
  it("a check from Zabbix says so and offers nothing to run, edit or delete (SPEC §18.33)", async () => {
    const zbx: Check = { ...CHECK, id: "z1", kind: "zabbix", target: "10101", fail_threshold: 1 };
    const { el } = await mount(true, [["GET", "/assets/ap1/checks", 200, [zbx, { ...CHECK, enabled: false }]]]);
    const row = el.querySelector<HTMLElement>('[data-check="z1"]')!;
    expect(row.textContent).toContain("สถานะจาก Zabbix (host 10101)");
    expect(row.textContent).toContain("ping ของเครื่องนี้ปิดไว้");
    expect(row.querySelector("[data-act]")).toBeNull();
    expect(check(el).querySelector('[data-act="run"]')).not.toBeNull(); // the paused ping is still there
  });

  it("shows uptime, the checks, and this device's maintenance windows (as text)", async () => {
    const { el } = await mount();
    expect(el.querySelector("[data-uptime]")?.textContent).toContain("99.5%");
    expect(check(el).textContent).toContain("ping 192.0.2.21");
    expect(check(el).textContent).toContain("ทุก 60 วิ");
    const w = el.querySelectorAll("[data-window]");
    expect(w.length).toBe(1);
    expect(w[0]?.textContent).toContain("ย้ายตู้ <b>");
    expect(w[0]?.querySelector("b")?.textContent).toBe("ย้ายตู้ <b>");
    expect(w[0]?.querySelector("b")?.children.length).toBe(0); // the user's "<b>" stays text
  });

  it("switches the charts to 7 days", async () => {
    const { el, calls } = await mount();
    el.querySelector<HTMLButtonElement>('[data-value="168"]')!.click();
    await flush(4);
    expect(calls.some((c) => c.path === "/assets/ap1/metrics?hours=168")).toBe(true);
    expect(el.querySelector("[data-uptime]")?.textContent).toContain("97.0%");
  });

  it("people without monitoring.config only read", async () => {
    const { el } = await mount(false);
    expect(el.querySelector("[data-act]")).toBeNull();
    expect(el.querySelector("#check-add")).toBeNull();
    expect(el.querySelector("form")).toBeNull();
  });

  it("adds a TCP check", async () => {
    const { el, calls, onChanged } = await mount(true, [["POST", "/assets/ap1/checks", 201, { ...CHECK, id: "c2", kind: "tcp", port: 22 }]]);
    el.querySelector<HTMLButtonElement>("#check-add")!.click();
    const f = el.querySelector<HTMLFormElement>("form.check-form")!;
    (f.querySelector("[name=kind]") as HTMLSelectElement).value = "tcp";
    (f.querySelector("[name=port]") as HTMLInputElement).value = "22";
    f.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush(6);
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ kind: "tcp", port: 22, interval_s: 60, fail_threshold: 3, warn_latency_ms: 200 });
    expect(onChanged).toHaveBeenCalled();
  });

  it("runs a check now and shows the answer", async () => {
    const { el } = await mount(true, [["POST", "/checks/c1/run", 200, { at: "2026-11-11T03:00:00Z", ok: true, latency_ms: 3.2, detail: "ตอบกลับ ping" }]]);
    check(el).querySelector<HTMLButtonElement>("[data-act=run]")!.click();
    await flush(4);
    expect(check(el).querySelector(".chk-result")?.textContent).toContain("ตอบกลับ ping");
  });

  it("switches a check off with its version", async () => {
    const { el, calls } = await mount(true, [["PATCH", "/checks/c1", 200, { ...CHECK, enabled: false, version: 3 }]]);
    check(el).querySelector<HTMLInputElement>("[data-act=enabled]")!.click();
    await flush(4);
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ version: 2, enabled: false });
  });

  it("deletes a check after a second click", async () => {
    const { el, calls } = await mount(true, [["DELETE", "/checks/c1", 204, null]]);
    const del = check(el).querySelector<HTMLButtonElement>("[data-act=delete]")!;
    del.click();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    del.click();
    await flush(4);
    expect(calls.find((c) => c.method === "DELETE")?.body).toEqual({ version: 2 });
  });

  it("starts a maintenance window from now", async () => {
    const { el, calls } = await mount(true, [["POST", "/maintenance-windows", 201, {}]]);
    const f = el.querySelector<HTMLFormElement>("form.mw-form")!;
    (f.querySelector("[name=hours]") as HTMLSelectElement).value = "2";
    (f.querySelector("[name=reason]") as HTMLInputElement).value = "เปลี่ยน UPS";
    f.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush(6);
    const body = calls.find((c) => c.method === "POST" && c.path === "/maintenance-windows")?.body as Record<string, string>;
    expect(body.asset_id).toBe("ap1");
    expect(body.reason).toBe("เปลี่ยน UPS");
    expect(new Date(body.ends_at ?? "").getTime() - new Date(body.starts_at ?? "").getTime()).toBe(2 * 3_600_000);
  });
});
