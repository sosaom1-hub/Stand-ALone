import { afterEach, describe, expect, it, vi } from "vitest";
import { setCsrfToken } from "../src/api/client";
import type { Placement } from "../src/api/types";
import { createDrawer } from "../src/ui/drawer";
import { AP, FLOOR, TYPES } from "./fixtures";
import { flush, server } from "./helpers";

const types = new Map([...TYPES, { ...TYPES[1]!, code: "ups", name_th: "UPS", default_u_height: 2 },
  { ...TYPES[0]!, code: "mini_rack", name_th: "แรคจิ๋ว" }].map((t) => [t.code, t]));
const placements = new Map(FLOOR.assets.map((pa) => [pa.asset.id, pa.placement as Placement]));
afterEach(() => { vi.unstubAllGlobals(); setCsrfToken(null); });

function open(routes: Parameters<typeof server>[0]) {
  const calls = server(routes);
  const onChanged = vi.fn(async () => {});
  const onDeleted = vi.fn();
  const d = createDrawer({ canEdit: true, types, onClose: () => {}, onSaved: () => {}, onSelect: () => {},
    placementOf: (id) => placements.get(id), onChanged, onDeleted });
  d.setEditMode(true);
  document.body.replaceChildren(d.el);
  return { d, calls, onChanged, onDeleted };
}

const RACK_VIEW = { asset: { ...AP, id: "rack", name: "ตู้ Rack 9U", type_code: "rack" }, u_capacity: 9, used_u: 3,
  free: [[3, 8]], contents: [],
  slots: [{ asset_id: "sw1", name: "Cisco Switch #1", type_code: "switch", u_start: 9, u_height: 1 },
          { asset_id: "ups", name: "UPS", type_code: "ups", u_start: 1, u_height: 2 }] };

describe("drawer in edit mode", () => {
  it("rotates a floor device by 90° keeping its spot", async () => {
    const { d, calls, onChanged } = open([["GET", "/assets/ap1", 200, AP], ["PUT", "/assets/ap1/placement", 200, {}]]);
    await d.show("ap1", "");
    d.el.querySelector<HTMLButtonElement>("#rotate")!.click();
    await flush();
    const put = calls.find((c) => c.method === "PUT")!;
    expect(put.body).toEqual({ mode: "floor", version: 1, floor_id: "f1", x_m: 12, y_m: 8, z_m: 0, rotation_deg: 90, mount: null });
    expect(onChanged).toHaveBeenCalled();
  });

  it("deletes only with a reason", async () => {
    const { d, calls, onDeleted } = open([["GET", "/assets/ap1", 200, AP], ["DELETE", "/assets/ap1", 204, null]]);
    await d.show("ap1", "");
    d.el.querySelector<HTMLButtonElement>("#delete")!.click();
    const form = d.el.querySelector<HTMLFormElement>("form#delete-form")!;
    form.requestSubmit();
    await flush();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    expect(d.el.querySelector("[role=alert]")?.textContent).toContain("เหตุผล");
    (form.elements.namedItem("reason") as HTMLInputElement).value = "ส่งคืนผู้ให้เช่า";
    form.requestSubmit();
    await flush();
    expect(calls.find((c) => c.method === "DELETE")!.body).toEqual({ version: 3, reason: "ส่งคืนผู้ให้เช่า" });
    expect(onDeleted).toHaveBeenCalledWith("ap1");
  });

  it("moves a rack device to another U", async () => {
    const sw = { ...AP, id: "sw1", name: "Cisco Switch #1", type_code: "switch" };
    const { d, calls } = open([["GET", "/assets/sw1", 200, sw], ["PUT", "/assets/sw1/placement", 200, {}]]);
    await d.show("sw1", "");
    const form = d.el.querySelector<HTMLFormElement>("form#u-form")!;
    (form.elements.namedItem("u_start") as HTMLInputElement).value = "5";
    form.requestSubmit();
    await flush();
    expect(calls.find((c) => c.method === "PUT")!.body).toEqual(
      { mode: "rack_u", version: 1, container_id: "rack", u_start: 5, u_height: 1 });
  });

  it("swaps neighbours in a rack with ▼", async () => {
    placements.set("ups", { ...(placements.get("sw1") as Placement), asset_id: "ups", u_start: 1, u_height: 2, version: 4 });
    const rack = { ...AP, id: "rack", name: "ตู้ Rack 9U", type_code: "rack" };
    const { d, calls } = open([["GET", "/assets/rack", 200, rack], ["GET", "/racks/rack", 200, RACK_VIEW],
                               ["POST", "/racks/rack/swap", 200, RACK_VIEW]]);
    await d.show("rack", "");
    await flush();
    d.el.querySelector<HTMLButtonElement>('[data-down="sw1"]')!.click();
    await flush();
    expect(calls.find((c) => c.path === "/racks/rack/swap")!.body).toEqual({ a: "sw1", a_version: 1, b: "ups", b_version: 4 });
    expect(d.el.querySelector<HTMLButtonElement>('[data-up="sw1"]')!.disabled).toBe(true);   // already on top
    expect(d.el.querySelector<HTMLButtonElement>('[data-down="ups"]')!.disabled).toBe(true); // already at the bottom
  });

  it("adds a new device into the highest free U", async () => {
    const rack = { ...AP, id: "rack", name: "ตู้ Rack 9U", type_code: "rack" };
    const created = { ...AP, id: "new1", name: "UPS ใหม่", type_code: "ups", version: 1 };
    const { d, calls } = open([["GET", "/assets/rack", 200, rack], ["GET", "/racks/rack", 200, RACK_VIEW],
                               ["POST", "/assets", 201, created], ["PUT", "/assets/new1/placement", 200, {}]]);
    await d.show("rack", "");
    await flush();
    const form = d.el.querySelector<HTMLFormElement>("form#add-to-rack")!;
    (form.elements.namedItem("type_code") as HTMLSelectElement).value = "ups";
    (form.elements.namedItem("name") as HTMLInputElement).value = "UPS ใหม่";
    form.requestSubmit();
    await flush(5);
    expect(calls.find((c) => c.method === "POST" && c.path === "/assets")!.body).toEqual({ name: "UPS ใหม่", type_code: "ups" });
    expect(calls.find((c) => c.method === "PUT")!.body).toEqual(
      { mode: "rack_u", version: 0, container_id: "rack", u_start: 7, u_height: 2 });
  });

  it("edits a rack's two-line label, also on a mini rack without U (SPEC §18.5)", async () => {
    const mini = { ...AP, id: "m1", name: "Mini Rack 1", type_code: "mini_rack" };
    const view = { asset: mini, u_capacity: null, used_u: 0, free: [], slots: [], contents: [],
      title: "Mini Rack 1", subtitle: "ตู้ย่อยชุด Network" };
    const { d, calls, onChanged } = open([["GET", "/assets/m1", 200, mini], ["GET", "/racks/m1", 200, view],
                                          ["PATCH", "/racks/m1/label", 200, { ...view, title: "Mini Rack A", subtitle: null }]]);
    await d.show("m1", "");
    await flush();
    const form = d.el.querySelector<HTMLFormElement>("form#rack-label")!;
    const title = form.elements.namedItem("title") as HTMLInputElement;
    expect(title.value).toBe("Mini Rack 1");
    expect(title.maxLength).toBe(80);
    title.value = "Mini Rack A";
    (form.elements.namedItem("subtitle") as HTMLInputElement).value = "";
    form.requestSubmit();
    await flush(5);
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ title: "Mini Rack A", subtitle: "" });
    expect(onChanged).toHaveBeenCalled(); // the scene redraws the label
  });

  it("shows the label but no label form outside edit mode", async () => {
    const rack = { ...AP, id: "rack", name: "ตู้ Rack 9U", type_code: "rack" };
    const { d } = open([["GET", "/assets/rack", 200, rack],
                        ["GET", "/racks/rack", 200, { ...RACK_VIEW, title: "Main Server Rack", subtitle: "ตู้หลัก" }]]);
    d.setEditMode(false);
    await d.show("rack", "");
    await flush();
    expect(d.el.querySelector("form#rack-label")).toBeNull();
    expect(d.el.querySelector(".rack-label")?.textContent).toBe("Main Server Rack · ตู้หลัก");
  });


  it("shows no edit actions outside edit mode", async () => {
    const { d } = open([["GET", "/assets/ap1", 200, AP]]);
    d.setEditMode(false);
    await d.show("ap1", "");
    expect(d.el.querySelector("#rotate")).toBeNull();
    expect(d.el.querySelector("#delete")).toBeNull();
  });
});
