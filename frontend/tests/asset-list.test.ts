import { describe, expect, it, vi } from "vitest";
import { createAssetList } from "../src/ui/asset-list";
import { FLOOR, TYPES } from "./fixtures";

const types = new Map(TYPES.map((t) => [t.code, t]));

describe("asset list", () => {
  it("groups by room, puts rack contents under the rack, and lists open-area items", () => {
    const list = createAssetList({ onSelect: () => {} });
    list.setData(FLOOR, types);
    const groups = [...list.el.querySelectorAll("details > summary")].map((s) => s.textContent);
    expect(groups[0]).toContain("ห้องระบบไฟ");
    expect(groups.some((g) => g?.includes("พื้นที่ส่วนกลาง"))).toBe(true);
    const sw = list.el.querySelector<HTMLButtonElement>('[data-id="sw1"]')!;
    expect(sw.textContent).toContain("U9");
    expect(sw.closest(".rack-children")).not.toBeNull();
  });

  it("filters by name, IP and type; user text stays text", () => {
    const list = createAssetList({ onSelect: () => {} });
    list.setData(FLOOR, types);
    const q = list.el.querySelector<HTMLInputElement>("input[type=search]")!;
    q.value = "192.0.2";
    q.dispatchEvent(new Event("input"));
    expect([...list.el.querySelectorAll("[data-id]")].map((b) => b.getAttribute("data-id"))).toEqual(["ap1"]);
    q.value = "สวิตช์";
    q.dispatchEvent(new Event("input"));
    // a match inside a rack keeps its rack visible as context
    expect([...list.el.querySelectorAll("[data-id]")].map((b) => b.getAttribute("data-id"))).toEqual(["rack", "sw1"]);
    q.value = "";
    q.dispatchEvent(new Event("input"));
    expect(list.el.querySelector("script")).toBeNull();
    expect(list.el.textContent).toContain("PC <script>");
  });

  it("reports clicks and marks the selection", () => {
    const onSelect = vi.fn();
    const list = createAssetList({ onSelect });
    list.setData(FLOOR, types);
    list.el.querySelector<HTMLButtonElement>('[data-id="ap1"]')!.click();
    expect(onSelect).toHaveBeenCalledWith("ap1");
    list.setSelected("ap1");
    expect(list.el.querySelector('[data-id="ap1"]')!.getAttribute("aria-pressed")).toBe("true");
  });

  it("shows each device's monitoring status as a dot with words for screen readers", () => {
    const list = createAssetList({ onSelect: () => {} });
    list.setData(FLOOR, types);
    list.setStatuses(new Map([["ap1", "down"], ["sw1", "ok"]]));
    const dot = list.el.querySelector('[data-id="ap1"] .sdot');
    expect(dot?.classList.contains("down")).toBe(true);
    expect(dot?.getAttribute("aria-label")).toBe("สถานะ: ล่ม");
    expect(list.el.querySelector('[data-id="rack"] .sdot')).toBeNull(); // no check = no dot
    const q = list.el.querySelector<HTMLInputElement>("input[type=search]")!;
    q.value = "Aruba";
    q.dispatchEvent(new Event("input"));
    expect(list.el.querySelector('[data-id="ap1"] .sdot.down')).not.toBeNull(); // survives a re-render
  });
});
