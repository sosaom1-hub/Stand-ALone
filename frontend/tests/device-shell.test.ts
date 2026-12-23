import { afterEach, describe, expect, it, vi } from "vitest";
import { start } from "../src/app";
import type { Fixture } from "../src/api/types";
import { ASSET_MIME } from "../src/lib/device-place";
import { fitViewBox } from "../src/plan2d/geometry";
import { FLOOR, TYPES } from "./fixtures";
import { PERMS, type Route, flush, server } from "./helpers";

const me = (role: string) => ({ user: { id: "1", username: "somchai", display_name: "สมชาย", email: null, role,
  is_active: true, must_change_password: false, last_login_at: null }, csrf_token: "c", permissions: PERMS[role] ?? [] });
const buildings = [{ id: "b1", code: "HQ", name: "สำนักงานใหญ่", floors: [FLOOR.floor] }];
const RECT = { left: 0, top: 0, width: 1000, height: 600, right: 1000, bottom: 600, x: 0, y: 0, toJSON: () => ({}) };
const WALL: Fixture = { id: "w1", floor_id: "f1", room_id: null, kind: "wall", x_m: 15, y_m: 6, z_m: 0, w_m: 4, d_m: 0.1, h_m: 2.7,
  rotation_deg: 0, props: {}, version: 1 };
const FL = { ...FLOOR, fixtures: [WALL] };
const PC1 = FLOOR.assets.find((a) => a.asset.id === "pc1")!;
const WAITING = { items: [{ id: "w9", name: "PC รอวาง", type_code: "pc", asset_code: "AS-9", ip_address: null, start_floor: 1 }],
  total: 1, page: 1, page_size: 200 };
const PC_ASSET = { ...PC1.asset, vendor: "Dell", model: "OptiPlex", is_asset: true, serial_no: "SN1", version: 2 };

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

function px(x: number, y: number): [number, number] {
  const vb = fitViewBox(FLOOR.floor, 1);
  const k = Math.min(RECT.width / vb.w, RECT.height / vb.h);
  return [(RECT.width - vb.w * k) / 2 + (x - vb.x) * k, (RECT.height - vb.h * k) / 2 + (y - vb.y) * k];
}
const key = (k: string, extra: KeyboardEventInit = {}) =>
  document.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...extra }));
function drag(type: string, target: Element, at: [number, number] = [0, 0]): Event {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(ev, { clientX: at[0], clientY: at[1] });
  Object.defineProperty(ev, "dataTransfer", { value: { types: [ASSET_MIME], setData: () => undefined, getData: () => "", effectAllowed: "" } });
  target.dispatchEvent(ev);
  return ev;
}

async function boot(role: string, routes: Route[] = [], opts: { view?: "2d" | "3d"; openPanel?: boolean } = {}) {
  localStorage.setItem("itops.view", opts.view ?? "2d");
  const calls = server([["GET", "/auth/me", 200, me(role)], ["GET", "/buildings", 200, buildings],
    ["GET", "/asset-types", 200, TYPES], ["GET", "/floors/f1", 200, FL],
    ["GET", "/assets?placed=false&q=&page_size=200&sort=name", 200, WAITING], ...routes]);
  document.body.replaceChildren();
  const el = document.createElement("div");
  document.body.append(el);
  history.replaceState(null, "", "/floors"); // the floor view itself (since q-perf-dash "/" builds no floor views behind the dashboard)
  await start(el);
  await flush(5);
  el.querySelector<SVGSVGElement>("svg.plan2d")!.getBoundingClientRect = () => RECT as DOMRect;
  el.querySelector<HTMLButtonElement>("#edit-mode")?.click();
  await flush(5);
  const panel = el.querySelector<HTMLElement>("#device-panel");
  if (opts.openPanel !== false && panel?.hidden) { el.querySelector<HTMLButtonElement>("#device-btn")?.click(); await flush(5); }
  return { el, calls };
}
const puts = (calls: { method: string; path: string; body: unknown }[], path: string) =>
  calls.filter((c) => c.method === "PUT" && c.path === path).map((c) => c.body as Record<string, unknown>);

describe("IT devices in the arrange mode, like decor (P6.15)", () => {
  it("in 3D the devices panel opens with the arrange mode; in 2D it waits for its button (the plan stays clear)", async () => {
    const three = await boot("it_system", [], { view: "3d", openPanel: false });
    expect(three.el.querySelector<HTMLElement>("#device-panel")!.hidden).toBe(false);
    const two = await boot("it_system", [], { openPanel: false });
    const btn = two.el.querySelector<HTMLButtonElement>("#device-btn")!;
    expect(two.el.querySelector<HTMLElement>("#device-panel")!.hidden).toBe(true);
    expect(btn.getAttribute("aria-label")).toBe("อุปกรณ์"); // icon-only in the narrow 2D dock: the name stays
    btn.click();
    await flush(5);
    expect(two.el.querySelector<HTMLElement>("#device-panel")!.hidden).toBe(false);
  });

  it("opened by itself in 3D it closes when you switch to 2D; opened by you it stays", async () => {
    const { el } = await boot("it_system", [], { view: "3d", openPanel: false });
    const panel = () => el.querySelector<HTMLElement>("#device-panel")!;
    expect(panel().hidden).toBe(false);
    el.querySelector<HTMLButtonElement>("#view-2d")!.click();
    await flush(3);
    expect(panel().hidden).toBe(true);
    el.querySelector<HTMLButtonElement>("#device-btn")!.click();
    el.querySelector<HTMLButtonElement>("#view-3d")!.click();
    el.querySelector<HTMLButtonElement>("#view-2d")!.click();
    await flush(3);
    expect(panel().hidden).toBe(false);
  });

  it("the devices panel lists what still needs a spot", async () => {
    const { el } = await boot("it_system");
    const panel = el.querySelector<HTMLElement>("#device-panel")!;
    expect(panel.hidden).toBe(false);
    expect(el.querySelector("#device-btn")?.getAttribute("aria-pressed")).toBe("true");
    expect(panel.querySelector('[data-asset="w9"]')?.textContent).toContain("รอวางชั้นนี้");
    expect(el.querySelector(".dock [data-type]")).toBeNull(); // the old chip palette is gone
  });

  it("drags a waiting device onto the plan: ghost red on a wall and refused, placed where it is let go", async () => {
    const { el, calls } = await boot("it_system", [["GET", "/assets/w9/placement", 200, { ...PC1.placement, asset_id: "w9", mode: "unplaced", version: 3 }],
      ["PUT", "/assets/w9/placement", 200, {}]]);
    const card = el.querySelector<HTMLElement>('#device-panel [data-asset="w9"]')!;
    const host = el.querySelector<HTMLElement>(".plan-host")!;
    drag("dragstart", card);
    expect(drag("dragover", host, px(15, 6)).defaultPrevented).toBe(true);
    expect(el.querySelector("[data-ghost]")?.classList.contains("bad")).toBe(true);
    drag("drop", host, px(15, 6));
    await flush(5);
    expect(puts(calls, "/assets/w9/placement")).toHaveLength(0);
    expect(el.querySelector(".toast")!.textContent).toContain("วางทับผนังไม่ได้");

    drag("dragstart", card);
    drag("dragover", host, px(6, 9));
    expect(el.querySelector("[data-ghost]")?.classList.contains("bad")).toBe(false);
    drag("drop", host, px(6, 9));
    await flush(6);
    expect(puts(calls, "/assets/w9/placement")[0]).toMatchObject({ mode: "floor", floor_id: "f1", x_m: 6, y_m: 9, version: 3 });
  });

  it("Delete takes the selected device off the plan (still in the register); Ctrl+Z puts it back", async () => {
    const { el, calls } = await boot("it_system", [["PUT", "/assets/pc1/placement", 200, {}],
      ["GET", "/assets/pc1/placement", 200, { ...PC1.placement, mode: "unplaced", version: 2 }], ["GET", "/assets/pc1", 200, PC_ASSET]]);
    el.querySelector<HTMLButtonElement>('.asset-list [data-id="pc1"]')!.click();
    await flush();
    key("Delete");
    await flush(8);
    expect(puts(calls, "/assets/pc1/placement")[0]).toEqual({ mode: "unplaced", version: PC1.placement.version });
    expect(calls.some((c) => c.method === "DELETE")).toBe(false); // never removed from the register
    expect(el.querySelector(".toast")!.textContent).toContain("ยังอยู่ในทะเบียน");
    key("z", { ctrlKey: true });
    await flush(8);
    expect(puts(calls, "/assets/pc1/placement")[1]).toMatchObject({ mode: "floor", x_m: 12, y_m: 3, version: 2 });
  });

  it("Ctrl+D adds another of the same kind beside it, without the codes that must be unique; R turns it", async () => {
    const made = { ...PC_ASSET, id: "c1", name: "PC <script> (สำเนา)", serial_no: null, version: 0 };
    const { el, calls } = await boot("it_system", [["GET", "/assets/pc1", 200, PC_ASSET], ["POST", "/assets", 201, made],
      ["PUT", "/assets/c1/placement", 200, {}], ["GET", "/assets/c1", 200, made], ["PUT", "/assets/pc1/placement", 200, {}]]);
    el.querySelector<HTMLButtonElement>('.asset-list [data-id="pc1"]')!.click();
    await flush();
    key("r");
    await flush(6);
    expect(puts(calls, "/assets/pc1/placement")[0]).toMatchObject({ mode: "floor", rotation_deg: 90 });
    key("d", { ctrlKey: true });
    await flush(10);
    const post = calls.find((c) => c.method === "POST" && c.path === "/assets")!;
    expect(post.body).toEqual({ name: "PC <script> (สำเนา)", type_code: "pc", vendor: "Dell", model: "OptiPlex", lifecycle: "in_use", is_asset: true });
    expect(puts(calls, "/assets/c1/placement")[0]).toMatchObject({ mode: "floor", x_m: 12.5, y_m: 3.5, version: 0 });
  });

  it("a viewer gets no devices panel", async () => {
    const { el } = await boot("it_operator");
    expect(el.querySelector("#device-panel")).toBeNull();
  });
});
