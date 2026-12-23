import { describe, expect, it } from "vitest";
import type { Alert, StatusView } from "../src/api/monitor";
import type { FloorDetail } from "../src/api/types";
import { STATUS_ORDER, ageText, summarize } from "../src/lib/floor-summary";
import { FLOOR } from "./fixtures";

const st = (asset_id: string, status: StatusView["status"]): StatusView => ({ asset_id, status, since: null, last_check_at: null, reason: "" });
const alert = (asset_id: string, state: Alert["state"] = "open"): Alert => ({ id: "al-" + asset_id, asset_id, asset_name: asset_id,
  severity: "down", title: "ล่ม", detail: "", state, opened_at: "2026-11-13T01:00:00Z", acked_at: null, acked_by_name: null,
  resolved_at: null, resolved_by_name: null, note: null });
const D = {
  ...FLOOR,
  fixtures: [
    { id: "d1", floor_id: "f1", room_id: null, kind: "decor", x_m: 1, y_m: 1, z_m: 0, w_m: 0.5, d_m: 0.5, h_m: 1, rotation_deg: 0, props: { model: "plant-tall" }, version: 1 },
    { id: "w1", floor_id: "f1", room_id: null, kind: "wall", x_m: 1, y_m: 1, z_m: 0, w_m: 3, d_m: 0.1, h_m: 2.7, rotation_deg: 0, props: {}, version: 1 },
  ],
} as FloorDetail;

describe("the floor at a glance (sidebar ภาพรวม / ข้อมูล)", () => {
  it("counts devices, racks, rooms and decor on the floor (devices in a rack included)", () => {
    const s = summarize(D, [], []);
    expect(s.devices).toBe(4); // rack, switch inside it, AP, PC
    expect(s.racks).toBe(1);
    expect(s.rooms).toBe(1);
    expect(s.decor).toBe(1);
  });

  it("groups devices by status, worst first; devices without a check are 'not monitored'", () => {
    const s = summarize(D, [st("sw1", "down"), st("ap1", "ok"), st("pc1", "warn")], []);
    expect(STATUS_ORDER).toEqual(["down", "warn", "ok", "nodata", "maintenance", "unmonitored"]);
    expect(s.byStatus.down).toEqual(["sw1"]);
    expect(s.byStatus.warn).toEqual(["pc1"]);
    expect(s.byStatus.ok).toEqual(["ap1"]);
    expect(s.byStatus.unmonitored).toEqual(["rack"]);
    expect(s.byStatus.nodata).toEqual([]);
  });

  it("only this floor's open alerts count", () => {
    const s = summarize(D, [], [alert("sw1"), alert("elsewhere"), alert("ap1", "ack")]);
    expect(s.alerts.map((a) => a.asset_id)).toEqual(["sw1"]);
  });

  it("types are counted most first", () => {
    const s = summarize(D, [], []);
    expect(s.byType[0]).toEqual({ code: expect.any(String), count: 1 });
    expect(s.byType.reduce((n, t) => n + t.count, 0)).toBe(4);
  });

  it("ages read like people say them", () => {
    const now = new Date("2026-11-13T12:00:00Z");
    expect(ageText("2026-11-13T11:59:40Z", now)).toBe("เมื่อสักครู่");
    expect(ageText("2026-11-13T11:45:00Z", now)).toBe("15 นาทีที่แล้ว");
    expect(ageText("2026-11-13T02:00:00Z", now)).toBe("10 ชั่วโมงที่แล้ว");
    expect(ageText("2026-11-10T12:00:00Z", now)).toBe("3 วันที่แล้ว");
    expect(ageText(null, now)).toBe("—");
  });
});
