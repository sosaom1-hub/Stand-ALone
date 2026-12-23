import { afterEach, describe, expect, it, vi } from "vitest";
import type { Alert, StatusView } from "../src/api/monitor";
import { createFloorInfo } from "../src/ui/floor-info";
import { createFloorOverview } from "../src/ui/floor-overview";
import { FLOOR, TYPES } from "./fixtures";
import { flush } from "./helpers";

afterEach(() => document.body.replaceChildren());

const types = new Map(TYPES.map((t) => [t.code, t]));
const st = (asset_id: string, status: StatusView["status"]): StatusView => ({ asset_id, status, since: null, last_check_at: null, reason: "" });
const ALERT: Alert = { id: "al1", asset_id: "sw1", asset_name: "Cisco Switch #1", severity: "down", title: "ping ไม่ตอบ", detail: "",
  state: "open", opened_at: "2026-11-13T01:00:00Z", acked_at: null, acked_by_name: null, resolved_at: null, resolved_by_name: null, note: null };
const AT = new Date("2026-11-13T09:30:05+07:00");

describe("sidebar ภาพรวม: the open floor at a glance", () => {
  function mount(dashboard = true) {
    const onSelect = vi.fn(), onAlerts = vi.fn(), onDashboard = vi.fn();
    const o = createFloorOverview({ types: () => types, onSelect, onAlerts, ...(dashboard ? { onDashboard } : {}) });
    document.body.append(o.el);
    o.update(FLOOR, [st("sw1", "down"), st("ap1", "ok")], [ALERT], { alive: true, beat_at: AT.toISOString(), started_at: null, checks: 3, host: null }, AT);
    return { el: o.el, onSelect, onAlerts, onDashboard, o };
  }

  it("names the floor and when the data is from; says whether the checker runs", () => {
    const { el } = mount();
    expect(el.querySelector("h3")?.textContent).toBe("ชั้น 1");
    expect(el.textContent).toContain("ข้อมูล ณ");
    expect(el.textContent).toContain("09:30:05");
    expect(el.textContent).toContain("ตัวตรวจทำงานอยู่");
  });

  it("counts every status in words, worst first; problems are open, the rest fold away", () => {
    const { el } = mount();
    const rows = [...el.querySelectorAll<HTMLButtonElement>("[data-status]")];
    expect(rows.map((r) => r.dataset["status"])).toEqual(["down", "warn", "ok", "nodata", "maintenance", "unmonitored"]);
    const down = el.querySelector<HTMLButtonElement>('[data-status="down"]')!;
    expect(down.textContent).toContain("ล่ม");
    expect(down.textContent).toContain("1");
    expect(down.getAttribute("aria-expanded")).toBe("true");
    expect(el.querySelector<HTMLButtonElement>('[data-status="ok"]')!.getAttribute("aria-expanded")).toBe("false");
    expect(el.querySelector<HTMLButtonElement>('[data-status="warn"]')!.disabled).toBe(true); // nothing to show
  });

  it("a device under a status takes you to it on the plan; names stay text", () => {
    const { el, onSelect } = mount();
    el.querySelector<HTMLButtonElement>('[data-status="unmonitored"]')!.click();
    const pc = el.querySelector<HTMLButtonElement>('[data-id="pc1"]')!;
    expect(pc.textContent).toContain("PC <script>");
    expect(pc.querySelector("script")).toBeNull();
    pc.click();
    expect(onSelect).toHaveBeenCalledWith("pc1");
  });

  it("shows this floor's open alerts and opens the alerts tab", () => {
    const { el, onAlerts } = mount();
    const box = el.querySelector<HTMLElement>("[data-alerts]")!;
    expect(box.textContent).toContain("แจ้งเตือนที่เปิดอยู่ 1");
    expect(box.textContent).toContain("Cisco Switch #1");
    box.querySelector<HTMLButtonElement>("button")!.click();
    expect(onAlerts).toHaveBeenCalled();
  });

  it("counts by type with bars, and links to the full dashboard when allowed", () => {
    const { el, onDashboard } = mount();
    expect(el.querySelectorAll("[data-type-row]").length).toBe(4);
    el.querySelector<HTMLButtonElement>("#fo-dashboard")!.click();
    expect(onDashboard).toHaveBeenCalled();
    expect(mount(false).el.querySelector("#fo-dashboard")).toBeNull();
  });

  it("one headline says what matters: what is down first, then warnings, then whether anything is checked at all", () => {
    const { el, o } = mount();
    const title = () => el.querySelector(".fo-title")?.textContent;
    expect(title()).toBe("ล่ม 1 เครื่อง");
    expect(el.querySelector<HTMLElement>(".fo-hero")?.dataset["tone"]).toBe("down");
    expect(el.querySelector(".fo-sub")?.textContent).toContain("ตรวจอยู่ 2 จาก 4 เครื่อง");
    o.update(FLOOR, [st("sw1", "warn")], [], null, AT);
    expect(title()).toBe("เตือน 1 เครื่อง");
    o.update(FLOOR, [st("sw1", "ok"), st("ap1", "ok")], [], null, AT);
    expect(title()).toBe("ปกติทุกเครื่องที่ตรวจ");
    o.update(FLOOR, [], [], null, AT);
    expect(title()).toBe("ยังไม่ได้ตั้งการตรวจ");
    expect(el.querySelector(".fo-ring-n")?.textContent).toContain("4");
  });

  it("warns when the checker has stopped", () => {
    const { el, o } = mount();
    o.update(FLOOR, [], [], { alive: false, beat_at: null, started_at: null, checks: 0, host: null }, AT);
    expect(el.textContent).toContain("ตัวตรวจหยุดทำงาน");
  });
});

describe("sidebar ข้อมูล: about this floor and where to go", () => {
  it("shows the floor's size and what is on it, the waiting count, and only the shortcuts the role may use", async () => {
    const openReports = vi.fn(), openDevices = vi.fn();
    const i = createFloorInfo({
      building: () => "สำนักงานใหญ่",
      waiting: async () => 3,
      onWaiting: openDevices,
      links: [{ id: "reports", label: "รายงานของชั้นนี้", icon: "download", onClick: openReports }],
      lastBackup: async () => "2026-11-12T18:00:00Z",
      now: () => new Date("2026-11-13T02:00:00Z"),
    });
    document.body.append(i.el);
    await i.update(FLOOR);
    await flush();
    const text = i.el.textContent ?? "";
    expect(text).toContain("สำนักงานใหญ่");
    expect(text).toContain("24.3 × 12.2 ม.");
    expect(text).toContain("สูง 2.7 ม.");
    expect(i.el.querySelector('[data-info="devices"]')?.textContent).toContain("4");
    expect(i.el.querySelector('[data-info="rooms"]')?.textContent).toContain("1");
    expect(i.el.querySelector("[data-waiting]")?.textContent).toContain("รอวางในชั้นนี้ 3");
    i.el.querySelector<HTMLButtonElement>("[data-waiting] button")!.click();
    expect(openDevices).toHaveBeenCalled();
    i.el.querySelector<HTMLButtonElement>('[data-link="reports"]')!.click();
    expect(openReports).toHaveBeenCalled();
    expect(i.el.querySelector("[data-backup]")?.textContent).toContain("8 ชั่วโมงที่แล้ว");
  });

  it("without backup rights there is no backup line; nothing waiting says so", async () => {
    const i = createFloorInfo({ building: () => null, waiting: async () => 0, links: [] });
    document.body.append(i.el);
    await i.update(FLOOR);
    await flush();
    expect(i.el.querySelector("[data-backup]")).toBeNull();
    expect(i.el.querySelector("[data-waiting]")?.textContent).toContain("ไม่มีอุปกรณ์รอวาง");
    expect(i.el.querySelector("[data-waiting] button")).toBeNull();
  });
});

describe("sidebar ข้อมูล: which version runs (SPEC §32.6)", () => {
  it("names a release and its commit; a working copy says it is a development build", async () => {
    const i = createFloorInfo({ building: () => null, waiting: async () => 0, links: [],
      version: async () => ({ version: "v2026.12.05", git_sha: "1a2b3c4d5e6f7a8b" }) });
    document.body.append(i.el);
    await i.update(FLOOR);
    await flush();
    expect(i.el.querySelector("[data-version]")?.textContent).toBe("เวอร์ชัน v2026.12.05 · 1a2b3c4");
    const dev = createFloorInfo({ building: () => null, waiting: async () => 0, links: [],
      version: async () => ({ version: "dev", git_sha: "" }) });
    await dev.update(FLOOR);
    await flush();
    expect(dev.el.querySelector("[data-version]")?.textContent).toBe("เวอร์ชันพัฒนา (dev)");
  });

  it("an unreachable server or no version source shows no version line", async () => {
    const i = createFloorInfo({ building: () => null, waiting: async () => 0, links: [],
      version: async () => { throw new Error("offline"); } });
    await i.update(FLOOR);
    await flush();
    expect(i.el.querySelector("[data-version]")).toBeNull();
    const none = createFloorInfo({ building: () => null, waiting: async () => 0, links: [] });
    await none.update(FLOOR);
    expect(none.el.querySelector("[data-version]")).toBeNull();
  });
});

describe("sidebar ข้อมูล: readiness tones", () => {
  it("draws the floor in miniature, and flags a backup older than a day (with words, not only colour)", async () => {
    const i = createFloorInfo({ building: () => null, waiting: async () => 0, links: [],
      lastBackup: async () => "2026-11-11T00:00:00Z", now: () => new Date("2026-11-13T02:00:00Z") });
    document.body.append(i.el);
    await i.update(FLOOR);
    await flush();
    expect(i.el.querySelector(".fi-plan svg")).not.toBeNull();
    expect(i.el.textContent).toContain("296 ตร.ม."); // 24.3 × 12.2 = 296.46, shown rounded
    const b = i.el.querySelector<HTMLElement>("[data-backup]")!;
    expect(b.dataset["tone"]).toBe("warn");
    expect(b.textContent).toContain("เก่ากว่า 26 ชั่วโมง");
    expect(i.el.querySelector<HTMLElement>("[data-waiting]")!.dataset["tone"]).toBe("ok");
  });
});
