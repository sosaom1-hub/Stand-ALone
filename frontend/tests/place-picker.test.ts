import { afterEach, describe, expect, it, vi } from "vitest";
import type { Floor } from "../src/api/types";
import { createPlacePicker, placesFrom } from "../src/ui/place-picker";

afterEach(() => document.body.replaceChildren());

const fl = (id: string, building_id: string, level: number, name = `ชั้น ${level}`): Floor =>
  ({ id, building_id, level, name, width_m: 10, depth_m: 10, height_m: 3, version: 1 });
const HQ = "hq";
const hqB = { id: "b1", name: "อาคารหลัก", site_id: HQ, floors: [fl("f1", "b1", 1), fl("f2", "b1", 2)] };
const ryB = { id: "b2", name: "อาคารระยอง", site_id: "ry", floors: [fl("r1", "b2", 1, "ชั้นล่าง")] };
const sites = [{ id: HQ, name: "สำนักงานใหญ่" }, { id: "ry", name: "ไซต์ระยอง" }, { id: "empty", name: "ไซต์ว่าง" }];

function mount(places = placesFrom([hqB, ryB], sites, HQ), current: Floor | null = hqB.floors[1] ?? null) {
  const onPick = vi.fn();
  const p = createPlacePicker({ onPick });
  document.body.append(p.el);
  p.set(places, current);
  const btn = p.el.querySelector<HTMLButtonElement>("#place-btn")!;
  const search = p.el.querySelector<HTMLInputElement>(".pp-search")!;
  const key = (k: string) => search.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
  const opts = () => [...p.el.querySelectorAll<HTMLElement>(".pp-opt")].map((x) => x.textContent);
  return { p, onPick, btn, search, key, opts };
}

describe("place picker (§37 NV.2)", () => {
  it("groups floors by site, top floor first; a site with no floors is left out; an unknown site goes under head office", () => {
    const places = placesFrom([hqB, ryB, { id: "b9", name: "X", site_id: "gone", floors: [fl("x1", "b9", 3)] }], sites, HQ);
    expect(places.map((s) => s.name)).toEqual(["สำนักงานใหญ่", "ไซต์ระยอง"]);
    expect(places[0]?.buildings.map((b) => b.floors.map((f) => f.level))).toEqual([[2, 1], [3]]);
    // no site list (the call failed): everything under head office
    expect(placesFrom([hqB], [], HQ).map((s) => s.name)).toEqual(["สำนักงานใหญ่"]);
  });

  it("the button names the site and floor; opening lists every floor with the current one chosen", () => {
    const { btn, opts, p, search } = mount();
    expect(btn.textContent).toContain("สำนักงานใหญ่");
    expect(btn.textContent).toContain("ชั้น 2");
    btn.click();
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(search);
    expect(opts()).toEqual(["ชั้น 2", "ชั้น 1", "ชั้นล่าง"]);
    expect([...p.el.querySelectorAll(".pp-gh")].map((x) => x.textContent)).toEqual(["สำนักงานใหญ่", "ไซต์ระยอง"]);
    expect(p.el.querySelector(".pp-opt[aria-selected=true]")?.textContent).toBe("ชั้น 2");
  });

  it("search narrows by site or floor name", () => {
    const { btn, search, opts, p } = mount();
    btn.click();
    search.value = "ระยอง";
    search.dispatchEvent(new Event("input"));
    expect(opts()).toEqual(["ชั้นล่าง"]);
    search.value = "zzz";
    search.dispatchEvent(new Event("input"));
    expect(opts()).toEqual([]);
    expect(p.el.querySelector<HTMLElement>(".pp-empty")!.hidden).toBe(false);
  });

  it("arrow keys move, Enter opens the floor and closes, focus back on the button", () => {
    const { btn, key, onPick, search } = mount();
    btn.click();
    key("ArrowDown"); // from ชั้น 2 to ชั้น 1
    expect(search.getAttribute("aria-activedescendant")).toBe("pp-o-f1");
    key("ArrowDown"); key("ArrowDown"); // wraps round to ชั้น 2
    expect(search.getAttribute("aria-activedescendant")).toBe("pp-o-f2");
    key("End");
    key("Enter");
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: "r1" }));
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(btn);
  });

  it("Escape and a click outside close it without picking; the current floor is not picked again", () => {
    const { btn, key, onPick, p } = mount();
    btn.click();
    key("Escape");
    expect(p.el.querySelector<HTMLElement>(".pp-pop")!.hidden).toBe(true);
    expect(document.activeElement).toBe(btn);
    btn.click();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(p.el.querySelector<HTMLElement>(".pp-pop")!.hidden).toBe(true);
    btn.click();
    key("Enter"); // the current floor
    expect(onPick).not.toHaveBeenCalled();
  });

  it("one site with one building: still a picker, naming the head office", () => {
    const { btn, opts } = mount(placesFrom([hqB], [{ id: HQ, name: "สำนักงานใหญ่" }], HQ), hqB.floors[0] ?? null);
    expect(btn.textContent).toContain("ชั้น 1");
    btn.click();
    expect(opts()).toEqual(["ชั้น 2", "ชั้น 1"]);
  });
});
