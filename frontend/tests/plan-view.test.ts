import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FloorDetail } from "../src/api/types";
import { fitViewBox } from "../src/plan2d/geometry";
import { type PlanHandlers, PlanView } from "../src/plan2d/plan-view";
import { FLOOR, TYPES } from "./fixtures";

const RECT = { left: 0, top: 0, width: 1000, height: 600, right: 1000, bottom: 600, x: 0, y: 0, toJSON: () => ({}) };
const DETAIL: FloorDetail = {
  ...FLOOR,
  fixtures: [
    { id: "w1", floor_id: "f1", room_id: null, kind: "wall", x_m: 12.15, y_m: 0.05, z_m: 0, w_m: 24.3, d_m: 0.1, h_m: 2.7,
      rotation_deg: 0, props: {}, version: 1 },
    { id: "d1", floor_id: "f1", room_id: null, kind: "desk", x_m: 10, y_m: 3, z_m: 0, w_m: 4, d_m: 1, h_m: 0.75,
      rotation_deg: 0, props: { label: "เคาน์เตอร์" }, version: 2 },
  ],
  plan_image: { id: "img1", floor_id: "f1", url: "/api/v1/plan-images/img1/file", filename: "f1.png", width_px: 2004,
    height_px: 1128, x_m: -2.25, y_m: -2.325, width_m: 30.06, depth_m: 16.92, opacity: 0.5, is_active: true, version: 1 },
};

/** plan metres → client pixels for the fitted view (inverse of clientToPlan). */
function px(x: number, y: number): [number, number] {
  const vb = fitViewBox(DETAIL.floor, 1);
  const k = Math.min(RECT.width / vb.w, RECT.height / vb.h);
  const ox = (RECT.width - vb.w * k) / 2;
  const oy = (RECT.height - vb.h * k) / 2;
  return [ox + (x - vb.x) * k, oy + (y - vb.y) * k];
}

function fire(target: Element, type: string, at: [number, number], extra: MouseEventInit = {}): void {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: at[0], clientY: at[1], button: 0, ...extra }));
}
/** Browsers deliver pointerup to the capturing <svg>, not the element that was pressed. */
function click(target: Element, at: [number, number], extra: MouseEventInit = {}): void {
  fire(target, "pointerdown", at, extra);
  fire(svg, "pointerup", at, extra);
}
/** Press on target; the rest goes to the <svg> (pointer capture), as in a browser. */
function drag(target: Element, from: [number, number], to: [number, number]): void {
  fire(target, "pointerdown", from);
  fire(svg, "pointermove", [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]);
  fire(svg, "pointermove", to);
  fire(svg, "pointerup", to);
}

let on: { [K in keyof PlanHandlers]: ReturnType<typeof vi.fn> };
let view: PlanView;
let svg: SVGSVGElement;

beforeEach(() => {
  document.body.replaceChildren();
  const host = document.createElement("div");
  document.body.append(host);
  on = { onPickAsset: vi.fn(), onSelect: vi.fn(), onMoveAsset: vi.fn(), onCreateRoom: vi.fn(), onCreateFixture: vi.fn(),
         onUpdateRoom: vi.fn(), onUpdateFixture: vi.fn() };
  view = new PlanView(host, on as unknown as PlanHandlers);
  svg = view.el;
  svg.getBoundingClientRect = () => RECT as DOMRect;
  view.load(DETAIL, new Map(TYPES.map((t) => [t.code, t])));
});

const q = (sel: string) => svg.querySelector(sel)!;

describe("rendering", () => {
  it("draws the background plan, rooms, fixtures and floor equipment (not rack contents)", () => {
    const img = q("image");
    expect(img.getAttribute("href")).toBe("/api/v1/plan-images/img1/file");
    expect([img.getAttribute("x"), img.getAttribute("width"), img.getAttribute("opacity")]).toEqual(["-2.25", "30.06", "0.5"]);
    expect(q('[data-k="room"]').getAttribute("points")).toBe("0,1 4,1 4,7 0,7");
    expect(q('[data-id="d1"]').getAttribute("transform")).toBe("translate(10 3) rotate(0)");
    expect(svg.textContent).toContain("เคาน์เตอร์");
    expect(svg.textContent).toContain("ห้องระบบไฟ");
    const ids = [...svg.querySelectorAll('[data-k="asset"]')].map((e) => e.getAttribute("data-id"));
    expect(ids.sort()).toEqual(["ap1", "pc1", "rack"]); // sw1 is inside the rack
    expect(svg.getAttribute("viewBox")).toBe("-1 -1 26.3 14.2");
  });

  it("puts user text in text nodes, never markup", () => {
    expect(svg.querySelector("script")).toBeNull();
    expect(svg.textContent).toContain("PC <script>");
  });

  it("hides labels on request", () => {
    view.setLabels(false);
    expect(svg.textContent).not.toContain("ห้องระบบไฟ");
  });
});

describe("view mode", () => {
  it("clicking a device picks it; clicking empty space clears", () => {
    click(q('[data-id="ap1"]'), px(12, 8));
    expect(on.onPickAsset).toHaveBeenLastCalledWith("ap1");
    expect(q('[data-id="ap1"]').classList.contains("sel")).toBe(true);
    click(svg, px(20, 10));
    expect(on.onPickAsset).toHaveBeenLastCalledWith(null);
  });

  it("dragging pans instead of editing", () => {
    drag(q('[data-id="d1"]'), px(10, 3), px(12, 3));
    expect(on.onUpdateFixture).not.toHaveBeenCalled();
    expect(svg.getAttribute("viewBox")).toBe("-3 -1 26.3 14.2");
  });
});

describe("edit mode", () => {
  beforeEach(() => view.setEditMode(true));

  it("draws a room corner by corner, snapping to 5 cm; Enter closes it", () => {
    view.setTool("room");
    click(svg, px(5.02, 5.01));
    click(svg, px(8.03, 5));
    click(svg, px(8, 7.98));
    expect(svg.querySelector("polyline.p2-draft")).not.toBeNull();
    view.key(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(on.onCreateRoom).toHaveBeenCalledWith([[5, 5], [8.05, 5], [8, 8]]);
  });

  it("clicking the first corner again also closes the room; Esc throws a draft away", () => {
    view.setTool("room");
    for (const p of [[1, 9], [3, 9], [3, 11], [1, 9]] as const) click(svg, px(p[0], p[1]));
    expect(on.onCreateRoom).toHaveBeenCalledWith([[1, 9], [3, 9], [3, 11]]);
    click(svg, px(5, 9));
    expect(view.key(new KeyboardEvent("keydown", { key: "Escape" }))).toBe(true);
    expect(svg.querySelector(".p2-draft")).toBeNull();
  });

  it("draws a wall from two clicks; Shift keeps it straight", () => {
    view.setTool("wall");
    click(svg, px(2, 9));
    fire(svg, "pointermove", px(6, 9.4));
    expect(svg.querySelector(".p2-measure")?.textContent).toMatch(/m$/);
    click(svg, px(6, 9.4), { shiftKey: true });
    expect(on.onCreateFixture).toHaveBeenCalledWith("wall", { x_m: 4, y_m: 9, w_m: 4, d_m: 0.1, rotation_deg: 0 });
  });

  it("drags out a desk and places a column with one click", () => {
    view.setTool("desk");
    click(svg, px(14, 6));
    click(svg, px(16, 7));
    expect(on.onCreateFixture).toHaveBeenLastCalledWith("desk", { x_m: 15, y_m: 6.5, w_m: 2, d_m: 1, rotation_deg: 0 });
    view.setTool("column");
    click(svg, px(20, 11));
    expect(on.onCreateFixture).toHaveBeenLastCalledWith("column", { x_m: 20, y_m: 11, w_m: 0.4, d_m: 0.4, rotation_deg: 0 });
  });

  it("selects then drags a fixture", () => {
    click(q('[data-id="d1"]'), px(10, 3));
    expect(on.onSelect).toHaveBeenLastCalledWith({ type: "fixture", id: "d1" });
    drag(q('[data-id="d1"]'), px(10, 3), px(11, 4.5));
    expect(on.onUpdateFixture).toHaveBeenCalledWith(expect.objectContaining({ id: "d1" }), { x_m: 11, y_m: 4.5 });
  });

  it("a selected room shows corner handles; dragging one reshapes the room", () => {
    click(q('[data-k="room"]'), px(2, 4));
    const handles = svg.querySelectorAll('[data-k="vertex"]');
    expect(handles.length).toBe(4);
    drag(handles[2]!, px(4, 7), px(5, 8));
    expect(on.onUpdateRoom).toHaveBeenCalledWith(expect.objectContaining({ id: "r1" }),
      { polygon: [[0, 1], [4, 1], [5, 8], [0, 7]] });
  });

  it("moving a selected room keeps it on the floor", () => {
    click(q('[data-k="room"]'), px(2, 4));
    drag(q('[data-k="room"]'), px(2, 4), px(-3, 5)); // x is already at the edge; only y can move
    expect(on.onUpdateRoom).toHaveBeenCalledWith(expect.objectContaining({ id: "r1" }),
      { polygon: [[0, 2], [4, 2], [4, 8], [0, 8]] });
  });

  it("dragging an unselected room pans (so you can't move rooms by accident)", () => {
    drag(q('[data-k="room"]'), px(2, 4), px(3, 4));
    expect(on.onUpdateRoom).not.toHaveBeenCalled();
  });

  it("wall end handles change length", () => {
    click(q('[data-id="w1"]'), px(5, 0.05));
    const ends = svg.querySelectorAll('[data-k="end"]');
    expect(ends.length).toBe(2);
    drag(ends[1]!, px(24.3, 0.05), px(20, 0.05));
    expect(on.onUpdateFixture).toHaveBeenCalledWith(expect.objectContaining({ id: "w1" }),
      expect.objectContaining({ w_m: 20, x_m: 10, rotation_deg: 0 }));
  });

  it("devices can be dragged in 2D too", () => {
    drag(q('[data-id="ap1"]'), px(12, 8), px(13, 8.5));
    expect(on.onMoveAsset).toHaveBeenCalledWith("ap1", 13, 8.5);
  });
});

describe("desk placement in 2D", () => {
  beforeEach(() => view.setEditMode(true));

  it("lights the desk a device is dragged over, then clears it on drop", () => {
    const pc = q('[data-id="pc1"]');
    fire(pc, "pointerdown", px(12, 3));
    fire(svg, "pointermove", px(11, 3));
    fire(svg, "pointermove", px(10, 3.2));
    expect(q('[data-id="d1"]').classList.contains("drop")).toBe(true);
    fire(svg, "pointermove", px(10, 8));
    expect(q('[data-id="d1"]').classList.contains("drop")).toBe(false);
    fire(svg, "pointermove", px(9, 3));
    fire(svg, "pointerup", px(9, 3));
    expect(on.onMoveAsset).toHaveBeenCalledWith("pc1", 9, 3);
    expect(svg.querySelector(".p2-fx.drop")).toBeNull();
  });

  it("does not light desks for ceiling gear", () => {
    view.load({ ...DETAIL, assets: DETAIL.assets.map((a) => a.asset.id === "ap1"
      ? { ...a, placement: { ...a.placement, mount: "ceiling" } } : a) }, new Map(TYPES.map((t) => [t.code, t])));
    view.setEditMode(true);
    fire(q('[data-id="ap1"]'), "pointerdown", px(12, 8));
    fire(svg, "pointermove", px(11, 5));
    fire(svg, "pointermove", px(10, 3));
    expect(svg.querySelector(".p2-fx.drop")).toBeNull();
  });

  it("marks each device's monitoring status on the plan and keeps it across re-renders", () => {
    view.setStatuses(new Map([["ap1", "down"]]));
    const mark = svg.querySelector('[data-id="ap1"] .p2-st');
    expect(mark?.getAttribute("class")).toBe("p2-st down");
    expect(svg.querySelector('[data-id="ap1"] title')?.textContent).toContain("ล่ม");
    view.setLabels(false);
    expect(svg.querySelector('[data-id="ap1"] .p2-st.down')).not.toBeNull();
    view.setStatuses(new Map());
    expect(svg.querySelector(".p2-st")).toBeNull();
  });

  it("rings the far ends of the open device's cables (SPEC §23) until told to stop", () => {
    view.setMarked(["ap1"]);
    expect(svg.querySelector('[data-id="ap1"]')?.classList.contains("linked")).toBe(true);
    view.setLabels(false); // a re-render keeps them
    expect(svg.querySelectorAll(".p2-asset.linked")).toHaveLength(1);
    view.setMarked([]);
    expect(svg.querySelector(".p2-asset.linked")).toBeNull();
  });
});

describe("room name label (SPEC §27)", () => {
  const label = () => q('[data-k="rlabel"]');
  const at = () => [Number(label().getAttribute("x")), Number(label().getAttribute("y"))];
  const placed = (x: number, y: number) => view.load({ ...DETAIL,
    rooms: DETAIL.rooms.map((r) => ({ ...r, label_x_m: x, label_y_m: y })) }, new Map(TYPES.map((t) => [t.code, t])));

  it("sits at the automatic spot until placed, then where it was placed", () => {
    expect(at()).toEqual([2, 1.6]);
    placed(8, 9);
    expect(at()).toEqual([8, 9]);
  });

  it("can't be dragged outside edit mode: dragging it pans", () => {
    drag(label(), px(2, 1.6), px(3, 3));
    expect(on.onUpdateRoom).not.toHaveBeenCalled();
  });

  describe("in edit mode", () => {
    beforeEach(() => view.setEditMode(true));

    it("drags anywhere on the floor (outside its room too), no need to select the room first", () => {
      expect(label().classList.contains("drag")).toBe(true);
      drag(label(), px(2, 1.6), px(9, 3));
      expect(on.onUpdateRoom).toHaveBeenCalledWith(expect.objectContaining({ id: "r1" }), { label_x_m: 9, label_y_m: 3 });
    });

    it("Esc while dragging puts it back and saves nothing", () => {
      fire(label(), "pointerdown", px(2, 1.6));
      fire(svg, "pointermove", px(5, 3));
      expect(at()).not.toEqual([2, 1.6]);
      expect(view.key(new KeyboardEvent("keydown", { key: "Escape" }))).toBe(true);
      expect(at()).toEqual([2, 1.6]);
      fire(svg, "pointerup", px(5, 3));
      expect(on.onUpdateRoom).not.toHaveBeenCalled();
    });

    it("moving the whole room takes a placed label along; moving a corner leaves it", () => {
      placed(2, 3);
      click(q('[data-k="room"]'), px(2, 4));
      drag(q('[data-k="room"]'), px(2, 4), px(3, 5));
      expect(on.onUpdateRoom).toHaveBeenLastCalledWith(expect.objectContaining({ id: "r1" }),
        { polygon: [[1, 2], [5, 2], [5, 8], [1, 8]], label_x_m: 3, label_y_m: 4 });
      drag(svg.querySelectorAll('[data-k="vertex"]')[2]!, px(4, 7), px(5, 8));
      expect(on.onUpdateRoom).toHaveBeenLastCalledWith(expect.objectContaining({ id: "r1" }),
        { polygon: [[0, 1], [4, 1], [5, 8], [0, 7]] });
    });

    it("an automatic label is not pinned when the room moves", () => {
      click(q('[data-k="room"]'), px(2, 4));
      drag(q('[data-k="room"]'), px(2, 4), px(3, 5));
      expect(on.onUpdateRoom).toHaveBeenLastCalledWith(expect.objectContaining({ id: "r1" }),
        { polygon: [[1, 2], [5, 2], [5, 8], [1, 8]] });
    });
  });
});
