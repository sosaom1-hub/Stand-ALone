import { afterEach, describe, expect, it, vi } from "vitest";
import { start } from "../src/app";
import type { FloorDetail } from "../src/api/types";
import { fitViewBox } from "../src/plan2d/geometry";
import { FLOOR, TYPES } from "./fixtures";
import { PERMS, type Route, flush, server } from "./helpers";

const me = (role = "it_system") => ({ user: { id: "1", username: "somchai", display_name: "สมชาย", email: null, role,
  is_active: true, must_change_password: false, last_login_at: null }, csrf_token: "c", permissions: PERMS[role] ?? [] });
const buildings = [{ id: "b1", code: "HQ", name: "สำนักงานใหญ่", floors: [FLOOR.floor] }];
const RECT = { left: 0, top: 0, width: 1000, height: 600, right: 1000, bottom: 600, x: 0, y: 0, toJSON: () => ({}) };
const WALL = { id: "x9", floor_id: "f1", room_id: null, kind: "wall", x_m: 4, y_m: 9, z_m: 0, w_m: 4, d_m: 0.1, h_m: 2.7,
  rotation_deg: 0, props: {}, version: 1 };

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

function px(x: number, y: number): [number, number] {
  const vb = fitViewBox(FLOOR.floor, 1);
  const k = Math.min(RECT.width / vb.w, RECT.height / vb.h);
  return [(RECT.width - vb.w * k) / 2 + (x - vb.x) * k, (RECT.height - vb.h * k) / 2 + (y - vb.y) * k];
}
function click(target: Element, at: [number, number]): void {
  const init = { bubbles: true, clientX: at[0], clientY: at[1], button: 0 };
  target.dispatchEvent(new MouseEvent("pointerdown", init));
  (target.closest("svg") ?? target).dispatchEvent(new MouseEvent("pointerup", init)); // pointer capture
}
const key = (k: string, extra: KeyboardEventInit = {}) =>
  document.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...extra }));

async function boot(role: string, routes: Route[] = []) {
  const calls = server([["GET", "/auth/me", 200, me(role)], ["GET", "/buildings", 200, buildings],
    ["GET", "/asset-types", 200, TYPES], ["GET", "/floors/f1", 200, FLOOR], ...routes]);
  document.body.replaceChildren();
  const el = document.createElement("div");
  document.body.append(el);
  history.replaceState(null, "", "/floors"); // the floor view itself (since q-perf-dash "/" builds no floor views behind the dashboard)
  await start(el);
  await flush(5);
  const svg = el.querySelector<SVGSVGElement>("svg.plan2d")!;
  svg.getBoundingClientRect = () => RECT as DOMRect;
  return { el, svg, calls };
}

describe("2D view in the shell", () => {
  it("switches between 3D and 2D and remembers the choice", async () => {
    const { el } = await boot("it_operator");
    expect(el.querySelector(".plan-host")!.hasAttribute("hidden")).toBe(true);
    el.querySelector<HTMLButtonElement>("#view-2d")!.click();
    expect(el.querySelector(".plan-host")!.hasAttribute("hidden")).toBe(false);
    expect(el.querySelector(".scene")!.hasAttribute("hidden")).toBe(true);
    expect(localStorage.getItem("itops.view")).toBe("2d");
    expect(el.querySelector("#edit-mode")).toBeNull(); // viewers can look, not edit
    expect(el.querySelectorAll('svg.plan2d [data-k="asset"]').length).toBe(3);
  });

  it("draws a wall, then undo deletes it and redo puts it back", async () => {
    localStorage.setItem("itops.view", "2d");
    const { el, svg, calls } = await boot("it_system", [
      ["POST", "/fixtures", 201, WALL], ["DELETE", "/fixtures/x9", 204, null],
    ]);
    const edit = el.querySelector<HTMLButtonElement>("#edit-mode")!;
    expect(edit.textContent).toContain("แก้ผัง");
    edit.click();
    expect(el.querySelector(".dock")!.classList.contains("plan")).toBe(true);
    el.querySelector<HTMLButtonElement>('[data-tool="wall"]')!.click();
    click(svg, px(2, 9));
    click(svg, px(6, 9));
    await flush(5);
    const post = calls.find((c) => c.method === "POST" && c.path === "/fixtures")!;
    expect(post.body).toMatchObject({ floor_id: "f1", kind: "wall", x_m: 4, y_m: 9, w_m: 4, d_m: 0.1, h_m: 2.7, rotation_deg: 0 });
    expect(post.headers.get("X-CSRF-Token")).toBe("c");

    const undo = el.querySelector<HTMLButtonElement>("#undo")!;
    expect(undo.disabled).toBe(false);
    key("z", { ctrlKey: true });
    await flush(5);
    expect(calls.some((c) => c.method === "DELETE" && c.path === "/fixtures/x9")).toBe(true);
    expect(el.querySelector(".toast")!.textContent).toContain("เลิกทำ");

    key("z", { ctrlKey: true, shiftKey: true });
    await flush(5);
    expect(calls.filter((c) => c.method === "POST" && c.path === "/fixtures").length).toBe(2);
  });

  it("shows the server's message when a save is refused", async () => {
    localStorage.setItem("itops.view", "2d");
    const { el, svg } = await boot("it_system", [
      ["POST", "/rooms", 422, { error: { code: "OUT_OF_BOUNDS", message: "ทุกจุดของห้องต้องอยู่ในพื้นที่ชั้น", details: {} } }],
    ]);
    el.querySelector<HTMLButtonElement>("#edit-mode")!.click();
    el.querySelector<HTMLButtonElement>('[data-tool="room"]')!.click();
    for (const p of [[5, 5], [8, 5], [8, 8]] as const) click(svg, px(p[0], p[1]));
    key("Enter");
    await flush(5);
    expect(el.querySelector(".toast")!.textContent).toContain("ทุกจุดของห้องต้องอยู่ในพื้นที่ชั้น");
    expect((el.querySelector<HTMLButtonElement>("#undo")!).disabled).toBe(true);
  });

  it("edits a selected room's name in the properties panel", async () => {
    localStorage.setItem("itops.view", "2d");
    const room = (FLOOR as FloorDetail).rooms[0]!;
    const { el, svg, calls } = await boot("it_system", [["PATCH", "/rooms/r1", 200, { ...room, name: "ห้องไฟฟ้า", version: 2 }]]);
    el.querySelector<HTMLButtonElement>("#edit-mode")!.click();
    click(svg.querySelector('[data-k="room"]')!, px(2, 4));
    const name = el.querySelector<HTMLInputElement>("#room-name")!;
    expect(name.value).toBe("ห้องระบบไฟ");
    name.value = "ห้องไฟฟ้า";
    name.dispatchEvent(new Event("change"));
    await flush(5);
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ version: 1, name: "ห้องไฟฟ้า", label_th: "ห้องไฟฟ้า" });
  });

  it("says where a room's label sits and can put a placed one back to automatic (SPEC §27)", async () => {
    localStorage.setItem("itops.view", "2d");
    const room = { ...(FLOOR as FloorDetail).rooms[0]!, label_x_m: 9, label_y_m: 3 };
    const { el, svg, calls } = await boot("it_system", [["GET", "/floors/f1", 200, { ...FLOOR, rooms: [room] }],
      ["PATCH", "/rooms/r1", 200, { ...room, label_x_m: null, label_y_m: null, version: 2 }]]);
    el.querySelector<HTMLButtonElement>("#edit-mode")!.click();
    click(svg.querySelector('[data-k="room"]')!, px(2, 4));
    expect(el.querySelector(".props")!.textContent).toContain("ตำแหน่งป้าย: วางเอง");
    el.querySelector<HTMLButtonElement>("#room-label-auto")!.click();
    await flush(5);
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ version: 1, label_x_m: null, label_y_m: null });
  });

  it("an automatic label has no reset button", async () => {
    localStorage.setItem("itops.view", "2d");
    const { el, svg } = await boot("it_system");
    el.querySelector<HTMLButtonElement>("#edit-mode")!.click();
    click(svg.querySelector('[data-k="room"]')!, px(2, 4));
    expect(el.querySelector(".props")!.textContent).toContain("ตำแหน่งป้าย: อัตโนมัติ");
    expect(el.querySelector("#room-label-auto")).toBeNull();
  });

  it("uploads a plan image as the raw file", async () => {
    localStorage.setItem("itops.view", "2d");
    const img = { id: "img1", floor_id: "f1", url: "/api/v1/plan-images/img1/file", filename: "แบบ ชั้น1.png", width_px: 10,
      height_px: 5, x_m: 0, y_m: 0, width_m: 24.3, depth_m: 12.15, opacity: 0.5, is_active: true, version: 1 };
    const { el, calls } = await boot("it_system", [["POST", "/floors/f1/plan-image", 201, img]]);
    el.querySelector<HTMLButtonElement>("#edit-mode")!.click();
    const input = el.querySelector<HTMLInputElement>("#plan-file")!;
    const file = new File([new Uint8Array([137, 80, 78, 71])], "แบบ ชั้น1.png", { type: "image/png" });
    Object.defineProperty(input, "files", { value: [file] });
    input.dispatchEvent(new Event("change"));
    await flush(5);
    const up = calls.find((c) => c.path === "/floors/f1/plan-image")!;
    expect(up.headers.get("Content-Type")).toBe("image/png");
    expect(up.headers.get("X-Filename")).toBe(encodeURIComponent("แบบ ชั้น1.png"));
  });
});
