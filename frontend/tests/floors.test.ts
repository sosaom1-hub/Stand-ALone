import { afterEach, describe, expect, it, vi } from "vitest";
import { start } from "../src/app";
import type { FloorDetail } from "../src/api/types";
import { AP, FLOOR, TYPES } from "./fixtures";
import { PERMS, type Route, flush, server } from "./helpers";

const me = (role: string) => ({ user: { id: "1", username: "somchai", display_name: "สมชาย", email: null, role,
  is_active: true, must_change_password: false, last_login_at: null }, csrf_token: "c", permissions: PERMS[role] ?? [] });
const F2 = { id: "f2", building_id: "b1", level: 2, name: "ชั้น 2", width_m: 20, depth_m: 10, height_m: 2.7, version: 1 };
const FLOOR2: FloorDetail = { floor: F2, rooms: [], fixtures: [], assets: [], racks: {}, plan_image: null };
const both = [{ id: "b1", code: "HQ", name: "สำนักงานใหญ่", floors: [FLOOR.floor, F2] }];
const onlyOne = [{ id: "b1", code: "HQ", name: "สำนักงานใหญ่", floors: [FLOOR.floor] }];

afterEach(() => {
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
  localStorage.clear();
});

async function boot(role: string, routes: Route[], path = "/") {
  history.replaceState(null, "", path);
  const calls = server([["GET", "/auth/me", 200, me(role)], ["GET", "/asset-types", 200, TYPES],
    ["GET", "/floors/f1", 200, FLOOR], ["GET", "/floors/f2", 200, FLOOR2], ...routes]);
  document.body.replaceChildren();
  const el = document.createElement("div");
  document.body.append(el);
  await start(el);
  await flush(8);
  return { el, calls };
}
const floorBtn = (el: HTMLElement, level: number) => el.querySelector<HTMLButtonElement>(`.floors [data-level="${level}"]`)!;

describe("floor selector", () => {
  it("home ('/') is the dashboard, with the floor loaded underneath", async () => {
    const { el } = await boot("it_operator", [["GET", "/buildings", 200, both]]);
    expect(location.pathname).toBe("/dashboard");
    expect(el.querySelector("#dashboard-title")?.textContent).toBe("ภาพรวม");
    expect(el.querySelector("#dashboard-btn")?.getAttribute("aria-current")).toBe("page");
  });

  it("q-perf-dash: the floor's 3D/2D views are built only once no page covers them", async () => {
    const { el } = await boot("it_operator", [["GET", "/buildings", 200, both]]);
    expect(el.querySelector(".asset-list [data-id]")).not.toBeNull(); // the floor's data is there underneath
    expect(el.querySelector(".p2-room")).toBeNull(); // but its plan (and 3D scene) waits
    el.querySelector<HTMLButtonElement>("button[aria-label='ไปที่ผังชั้น']")!.click();
    await flush(4);
    expect(location.pathname).toBe("/floors/1");
    expect(el.querySelector(".p2-room")).not.toBeNull();
  });

  it("lists every floor, opens the lowest first and switches with a deep link", async () => {
    const { el, calls } = await boot("it_operator", [["GET", "/buildings", 200, both]], "/floors");
    const tabs = [...el.querySelectorAll(".floors [data-level]")];
    expect(tabs.map((b) => b.getAttribute("aria-label"))).toEqual(["ชั้น 1", "ชั้น 2"]);
    expect(tabs.map((b) => b.textContent)).toEqual(["1", "2"]); // Q21: "ชั้น" once, then the numbers
    expect(el.querySelector(".floors .fl-pre")?.textContent).toBe("ชั้น");
    expect(floorBtn(el, 1).getAttribute("aria-pressed")).toBe("true");
    expect(location.pathname).toBe("/floors/1");

    floorBtn(el, 2).click();
    await flush(5);
    expect(calls.some((c) => c.path === "/floors/f2")).toBe(true);
    expect(el.querySelector("#floor-name")?.textContent).toContain("ชั้น 2");
    expect(floorBtn(el, 2).getAttribute("aria-pressed")).toBe("true");
    expect(location.pathname).toBe("/floors/2");
    expect(el.querySelectorAll(".asset-list [data-id]").length).toBe(0);
  });

  it("§37 NV.2: PageUp / PageDown step floors; the header picker opens another site's floor; the strip shows this building only", async () => {
    const R1 = { id: "r1", building_id: "b2", level: 1, name: "ชั้นล่าง", width_m: 20, depth_m: 10, height_m: 2.7, version: 1 };
    const twoSites = [...both.map((b) => ({ ...b, site_id: "hq" })), { id: "b2", code: "RY", name: "ระยอง", site_id: "ry", floors: [R1] }];
    const { el, calls } = await boot("it_operator", [["GET", "/buildings", 200, twoSites],
      ["GET", "/sites", 200, [{ id: "hq", name: "สำนักงานใหญ่", status: "active" }, { id: "ry", name: "ไซต์ระยอง", status: "active" }]],
      ["GET", "/floors/r1", 200, { ...FLOOR2, floor: R1 }]], "/floors");
    expect([...el.querySelectorAll(".floors [data-level]")].map((b) => b.getAttribute("aria-label"))).toEqual(["ชั้น 1", "ชั้น 2"]);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true, cancelable: true }));
    await flush(5);
    expect(location.pathname).toBe("/floors/2");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true, cancelable: true })); // already the top
    await flush(5);
    expect(location.pathname).toBe("/floors/2");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true, cancelable: true }));
    await flush(5);
    expect(location.pathname).toBe("/floors/1");

    const picker = el.querySelector<HTMLButtonElement>("#place-btn")!;
    expect(picker.textContent).toContain("สำนักงานใหญ่");
    picker.click();
    el.querySelector<HTMLElement>("#pp-o-r1")!.click();
    await flush(5);
    expect(calls.some((c) => c.path === "/floors/r1")).toBe(true);
    expect(picker.textContent).toContain("ไซต์ระยอง");
    expect([...el.querySelectorAll(".floors [data-level]")].map((b) => b.getAttribute("aria-label"))).toEqual(["ชั้นล่าง"]);
  });

  it("the back button returns to the previous floor", async () => {
    const { el } = await boot("it_operator", [["GET", "/buildings", 200, both]], "/floors");
    floorBtn(el, 2).click();
    await flush(5);
    history.back();
    await new Promise((r) => setTimeout(r, 30));
    await flush(5);
    expect(el.querySelector("#floor-name")?.textContent).toContain("ชั้น 1");
  });

  it("opens the floor and device named in the URL", async () => {
    const { el } = await boot("it_operator", [["GET", "/buildings", 200, both], ["GET", "/assets/ap1", 200, AP]], "/floors/1?asset=ap1");
    expect(el.querySelector(".drawer")?.classList.contains("on")).toBe(true);
    expect(el.querySelector(".drawer h2")?.textContent).toContain("Aruba AP #1");

    const two = await boot("it_operator", [["GET", "/buildings", 200, both]], "/floors/2");
    expect(two.el.querySelector("#floor-name")?.textContent).toContain("ชั้น 2");
  });

  it("follows a device link to the floor it is really on", async () => {
    const elsewhere = { ...FLOOR2, assets: [{ asset: { ...FLOOR.assets[2]!.asset, id: "zz", name: "AP ชั้นสอง" },
      placement: { ...FLOOR.assets[2]!.placement, asset_id: "zz", floor_id: "f2" } }] };
    const { el } = await boot("it_operator", [
      ["GET", "/buildings", 200, both], ["GET", "/floors/f2", 200, elsewhere],
      ["GET", "/assets/zz/placement", 200, { ...FLOOR.assets[2]!.placement, asset_id: "zz", floor_id: "f2" }],
      ["GET", "/assets/zz", 200, { ...AP, id: "zz", name: "AP ชั้นสอง" }],
    ], "/floors/1?asset=zz");
    expect(el.querySelector("#floor-name")?.textContent).toContain("ชั้น 2");
    expect(location.pathname + location.search).toBe("/floors/2?asset=zz");
  });

  it("selecting a device puts it in the URL so the link can be shared", async () => {
    const { el } = await boot("it_operator", [["GET", "/buildings", 200, both], ["GET", "/assets/ap1", 200, AP]]);
    el.querySelector<HTMLButtonElement>('.asset-list [data-id="ap1"]')!.click();
    await flush();
    expect(location.search).toBe("?asset=ap1");
    el.querySelector<HTMLButtonElement>(".drawer .x")!.click();
    expect(location.search).toBe("");
  });
});

describe("history after a move", () => {
  it("back shows the previous floor without chasing the device that left it", async () => {
    const moved = { ...FLOOR.assets[2]!.placement, floor_id: "f2", x_m: 10, y_m: 5, version: 2 };
    const on2 = { ...FLOOR2, assets: [{ asset: FLOOR.assets[2]!.asset, placement: moved }] };
    const { el } = await boot("it_system", [["GET", "/buildings", 200, both], ["GET", "/assets/ap1", 200, AP],
      ["PUT", "/assets/ap1/placement", 200, moved], ["GET", "/floors/f2", 200, on2],
      ["GET", "/assets/ap1/placement", 200, moved]]);
    el.querySelector<HTMLButtonElement>("#edit-mode")!.click();
    el.querySelector<HTMLButtonElement>('.asset-list [data-id="ap1"]')!.click();
    await flush(5);
    el.querySelector<HTMLButtonElement>("#move-floor-btn")!.click();
    await flush(8);
    expect(location.pathname).toBe("/floors/2");
    server([["GET", "/auth/me", 200, me("editor")], ["GET", "/floors/f1", 200, { ...FLOOR, assets: FLOOR.assets.filter((a) => a.asset.id !== "ap1") }],
      ["GET", "/assets/ap1/placement", 200, moved]]);
    history.back();
    await new Promise((r) => setTimeout(r, 30));
    await flush(8);
    expect(el.querySelector("#floor-name")?.textContent).toContain("ชั้น 1");
    expect(location.pathname + location.search).toBe("/floors/1");
  });
});

describe("adding a floor", () => {
  it("is admin only", async () => {
    const { el } = await boot("it_system", [["GET", "/buildings", 200, both]]);
    expect(el.querySelector("#add-floor")).toBeNull();
  });

  it("admin creates floor 2 with sensible defaults and lands on it", async () => {
    const { el, calls } = await boot("admin", [["GET", "/buildings", 200, onlyOne], ["POST", "/floors", 201, F2]]);
    el.querySelector<HTMLButtonElement>("#add-floor")!.click();
    const form = el.querySelector<HTMLFormElement>("#floor-form")!;
    expect(form.querySelector<HTMLInputElement>("[name=level]")!.value).toBe("2");
    expect(form.querySelector<HTMLInputElement>("[name=name]")!.value).toBe("ชั้น 2");
    expect(form.querySelector<HTMLInputElement>("[name=width_m]")!.value).toBe("24.3");
    server([["GET", "/auth/me", 200, me("admin")], ["GET", "/asset-types", 200, TYPES], ["GET", "/floors/f1", 200, FLOOR],
      ["GET", "/floors/f2", 200, FLOOR2], ["GET", "/buildings", 200, both], ["POST", "/floors", 201, F2]]);
    form.querySelector<HTMLInputElement>("[name=width_m]")!.value = "20";
    form.querySelector<HTMLInputElement>("[name=depth_m]")!.value = "10";
    form.requestSubmit();
    await flush(8);
    expect(el.querySelector("#floor-form")).toBeNull();
    expect(el.querySelector("#floor-name")?.textContent).toContain("ชั้น 2");
    expect(location.pathname).toBe("/floors/2");
    expect(calls.length).toBeGreaterThan(0);
  });

  it("shows the server's reason when the level already exists", async () => {
    const { el } = await boot("admin", [["GET", "/buildings", 200, onlyOne],
      ["POST", "/floors", 409, { error: { code: "DUPLICATE_LEVEL", message: "อาคารนี้มีชั้น 2 อยู่แล้ว", details: {} } }]]);
    el.querySelector<HTMLButtonElement>("#add-floor")!.click();
    el.querySelector<HTMLFormElement>("#floor-form")!.requestSubmit();
    await flush(5);
    expect(el.querySelector("#floor-form .err")?.textContent).toBe("อาคารนี้มีชั้น 2 อยู่แล้ว");
  });

  it("checks the numbers before sending", async () => {
    const { el, calls } = await boot("admin", [["GET", "/buildings", 200, onlyOne]]);
    el.querySelector<HTMLButtonElement>("#add-floor")!.click();
    const form = el.querySelector<HTMLFormElement>("#floor-form")!;
    form.querySelector<HTMLInputElement>("[name=width_m]")!.value = "0";
    form.requestSubmit();
    await flush();
    expect(form.querySelector(".err")?.textContent).toContain("ขนาด");
    expect(calls.some((c) => c.method === "POST" && c.path === "/floors")).toBe(false);
  });
});

describe("moving a device to another floor", () => {
  it("places it in the middle of the chosen floor and follows it there", async () => {
    const moved = { ...FLOOR.assets[2]!.placement, floor_id: "f2", x_m: 10, y_m: 5, version: 2 };
    const on2 = { ...FLOOR2, assets: [{ asset: FLOOR.assets[2]!.asset, placement: moved }] };
    const { el, calls } = await boot("it_system", [["GET", "/buildings", 200, both], ["GET", "/assets/ap1", 200, AP],
      ["PUT", "/assets/ap1/placement", 200, moved], ["GET", "/floors/f2", 200, on2]]);
    el.querySelector<HTMLButtonElement>("#edit-mode")!.click();
    el.querySelector<HTMLButtonElement>('.asset-list [data-id="ap1"]')!.click();
    await flush(5);
    const pick = el.querySelector<HTMLSelectElement>("#move-floor")!;
    expect([...pick.options].map((o) => o.textContent)).toEqual(["ชั้น 2"]);
    el.querySelector<HTMLButtonElement>("#move-floor-btn")!.click();
    await flush(8);
    const put = calls.find((c) => c.method === "PUT")!;
    expect(put.body).toMatchObject({ mode: "floor", version: 1, floor_id: "f2", x_m: 10, y_m: 5 });
    expect(location.pathname + location.search).toBe("/floors/2?asset=ap1");
    expect(el.querySelector("#floor-name")?.textContent).toContain("ชั้น 2");
  });

  it("is not offered for things inside a rack", async () => {
    const { el } = await boot("it_system", [["GET", "/buildings", 200, both],
      ["GET", "/assets/sw1", 200, { ...AP, id: "sw1", name: "Cisco Switch #1", type_code: "switch" }]]);
    el.querySelector<HTMLButtonElement>("#edit-mode")!.click();
    el.querySelector<HTMLButtonElement>('.asset-list [data-id="sw1"]')!.click();
    await flush(5);
    expect(el.querySelector("#move-floor")).toBeNull();
  });
});
