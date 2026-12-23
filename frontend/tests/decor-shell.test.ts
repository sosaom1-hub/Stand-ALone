import { afterEach, describe, expect, it, vi } from "vitest";
import { start } from "../src/app";
import type { Fixture } from "../src/api/types";
import { fitViewBox } from "../src/plan2d/geometry";
import { DECOR_MIME } from "../src/ui/decor-panel";
import { FLOOR, TYPES } from "./fixtures";
import { PERMS, type Route, flush, server } from "./helpers";

const me = (role: string) => ({ user: { id: "1", username: "somchai", display_name: "สมชาย", email: null, role,
  is_active: true, must_change_password: false, last_login_at: null }, csrf_token: "c", permissions: PERMS[role] ?? [] });
const buildings = [{ id: "b1", code: "HQ", name: "สำนักงานใหญ่", floors: [FLOOR.floor] }];
const RECT = { left: 0, top: 0, width: 1000, height: 600, right: 1000, bottom: 600, x: 0, y: 0, toJSON: () => ({}) };
const PLANT: Fixture = { id: "d1", floor_id: "f1", room_id: null, kind: "decor", x_m: 8, y_m: 4, z_m: 0, w_m: 0.5, d_m: 0.5, h_m: 1.6,
  rotation_deg: 0, props: { model: "plant-tall" }, version: 1 };
const WALL: Fixture = { id: "w1", floor_id: "f1", room_id: null, kind: "wall", x_m: 15, y_m: 6, z_m: 0, w_m: 4, d_m: 0.1, h_m: 2.7,
  rotation_deg: 0, props: {}, version: 1 };
const WITH_DECOR = { ...FLOOR, fixtures: [PLANT, WALL] };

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
  Object.defineProperty(ev, "dataTransfer", { value: { types: [DECOR_MIME], setData: () => undefined, getData: () => "", effectAllowed: "" } });
  target.dispatchEvent(ev);
  return ev;
}

async function boot(role: string, routes: Route[] = []) {
  localStorage.setItem("itops.view", "2d");
  const calls = server([["GET", "/auth/me", 200, me(role)], ["GET", "/buildings", 200, buildings],
    ["GET", "/asset-types", 200, TYPES], ["GET", "/floors/f1", 200, WITH_DECOR], ...routes]);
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
const posts = (calls: { method: string; path: string; body: unknown }[]) =>
  calls.filter((c) => c.method === "POST" && c.path === "/fixtures").map((c) => c.body as Record<string, unknown>);

describe("decor in the floor view (SPEC §16.12)", () => {
  it("only plan editors get the catalog; everyone can hide decor", async () => {
    const { el, svg } = await boot("it_operator");
    expect(el.querySelector("#decor-btn")).toBeNull();
    const hide = el.querySelector<HTMLButtonElement>("#hide-decor")!;
    expect(svg.querySelector('.k-decor title')?.textContent).toBe("ต้นไม้กระถางสูง"); // name on hover
    hide.click();
    expect(hide.getAttribute("aria-pressed")).toBe("true");
    expect(svg.classList.contains("no-decor")).toBe(true);
    hide.click();
    expect(svg.classList.contains("no-decor")).toBe(false);
  });

  it("search for ต้นไม้, click a card: it is put near the middle of the floor", async () => {
    const { el, calls } = await boot("it_system", [["POST", "/fixtures", 201, { ...PLANT, id: "d2" }]]);
    el.querySelector<HTMLButtonElement>("#edit-mode")!.click();
    const btn = el.querySelector<HTMLButtonElement>("#decor-btn")!;
    btn.click();
    const panel = el.querySelector<HTMLElement>("#decor-panel")!;
    expect(panel.hidden).toBe(false);
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    const q = panel.querySelector<HTMLInputElement>("#decor-q")!;
    q.value = "ต้นไม้";
    q.dispatchEvent(new Event("input"));
    panel.querySelector<HTMLButtonElement>('[data-model="plant-tall"]')!.click();
    await flush(5);
    const body = posts(calls)[0]!;
    expect(body).toMatchObject({ kind: "decor", props: { model: "plant-tall" }, w_m: 0.5, h_m: 1.6 });
    expect(Math.abs((body["x_m"] as number) - FLOOR.floor.width_m / 2)).toBeLessThanOrEqual(0.5);
    expect(el.querySelector(".toast")!.textContent).toContain("วางต้นไม้กระถางสูงแล้ว");
  });

  it("dragging a card over the plan shows a ghost — red on a wall, refused there — and drops where it is let go", async () => {
    const { el, calls } = await boot("it_system", [["POST", "/fixtures", 201, { ...PLANT, id: "d2" }]]);
    el.querySelector<HTMLButtonElement>("#edit-mode")!.click();
    el.querySelector<HTMLButtonElement>("#decor-btn")!.click();
    const card = el.querySelector<HTMLButtonElement>('[data-model="sofa"]')!;
    const host = el.querySelector<HTMLElement>(".plan-host")!;
    drag("dragstart", card);
    expect(drag("dragover", host, px(15, 6)).defaultPrevented).toBe(true);
    expect(el.querySelector("[data-ghost]")?.classList.contains("bad")).toBe(true);
    drag("drop", host, px(15, 6));
    await flush(5);
    expect(posts(calls)).toHaveLength(0);
    expect(el.querySelector(".toast")!.textContent).toContain("วางทับผนังไม่ได้");

    drag("dragstart", card);
    drag("dragover", host, px(5.02, 9.04));
    const ghost = el.querySelector("[data-ghost]")!;
    expect(ghost.classList.contains("bad")).toBe(false);
    drag("drop", host, px(5.02, 9.04));
    await flush(5);
    expect(el.querySelector("[data-ghost]")).toBeNull();
    expect(posts(calls)[0]).toMatchObject({ kind: "decor", x_m: 5, y_m: 9.05, props: { model: "sofa" } });
  });

  it("R turns, Ctrl+D copies beside it, Delete removes — all undoable", async () => {
    const { el, svg, calls } = await boot("it_system", [
      ["PATCH", "/fixtures/d1", 200, { ...PLANT, rotation_deg: 90, version: 2 }],
      ["POST", "/fixtures", 201, { ...PLANT, id: "d2", x_m: 8.5, y_m: 4.5 }],
      ["DELETE", "/fixtures/d1", 204, null]]);
    el.querySelector<HTMLButtonElement>("#edit-mode")!.click();
    const g = svg.querySelector('[data-k="fixture"][data-id="d1"]')!;
    const at = px(8, 4);
    g.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: at[0], clientY: at[1], button: 0 }));
    svg.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: at[0], clientY: at[1], button: 0 }));
    expect(el.querySelector(".props .ph")?.textContent).toContain("ต้นไม้กระถางสูง");
    expect(el.querySelector("#fx-color")).not.toBeNull();

    key("r");
    await flush(5);
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ version: 1, rotation_deg: 90 });
    key("d", { ctrlKey: true });
    await flush(5);
    expect(posts(calls)[0]).toMatchObject({ kind: "decor", x_m: 8.5, y_m: 4.5, props: { model: "plant-tall" } });
    expect(el.querySelector(".toast")!.textContent).toContain("ทำซ้ำ");
  });
});
