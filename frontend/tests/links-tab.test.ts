import { afterEach, describe, expect, it, vi } from "vitest";
import { setCsrfToken } from "../src/api/client";
import type { AssetLinks, LinkSide } from "../src/api/network";
import { createDrawer } from "../src/ui/drawer";
import { createLinksTab } from "../src/ui/links-tab";
import { AP, TYPES } from "./fixtures";
import { flush, server } from "./helpers";

afterEach(() => { vi.unstubAllGlobals(); setCsrfToken(null); document.body.replaceChildren(); });

const SW = { ...AP, id: "sw1", name: "SW-F1-01", type_code: "switch", asset_code: "EQ-SW-1" };
const side = (over: Partial<LinkSide> = {}): LinkSide => ({
  id: "l1", version: 1, end: "a", port: "5", peer_id: "pc1", peer_name: "PC-ACC-01", peer_code: null, peer_type_code: "pc",
  peer_port: null, peer_status: "ok", medium: "utp", vlan: "10", note: "", created_at: "2026-11-19T02:00:00Z", ...over,
});
const links = (over: Partial<AssetLinks> = {}): AssetLinks => ({
  asset_id: "sw1", port_count: 0, links: [side()], ports: [], route: [], ...over,
});

function tab(canEdit: boolean, data: AssetLinks, more: Parameters<typeof server>[0] = []) {
  const calls = server([["GET", "/assets/sw1/links", 200, data], ...more]);
  const onOpen = vi.fn();
  const onPeers = vi.fn();
  const onAssetChanged = vi.fn();
  const el = createLinksTab({ asset: SW, canEdit, onOpen, onPeers, onAssetChanged });
  document.body.append(el);
  return { el, calls, onOpen, onPeers, onAssetChanged };
}

describe("การเชื่อมต่อ tab (SPEC §23)", () => {
  it("lists the cables with the far end, which opens that device, and tells the plan who they are", async () => {
    const { el, onOpen, onPeers } = tab(false, links());
    await flush(5);
    const row = el.querySelector("[data-link=l1]");
    expect(row?.textContent).toContain("5");
    expect(row?.textContent).toContain("PC-ACC-01");
    expect(row?.textContent).toContain("VLAN 10");
    expect(onPeers).toHaveBeenCalledWith(["pc1"]);
    el.querySelector<HTMLButtonElement>("[data-open=pc1]")!.click();
    expect(onOpen).toHaveBeenCalledWith("pc1");
    expect(el.querySelector("form")).toBeNull(); // an operator only looks
    expect(el.querySelector("[data-remove]")).toBeNull();
    expect(el.querySelector<HTMLAnchorElement>(".lk-xlsx")?.getAttribute("href")).toBe("/api/v1/assets/sw1/ports.xlsx");
  });

  it("shows the route up, each hop a device to open", async () => {
    const { el } = tab(false, links({ route: [
      { asset_id: "sw1", name: "SW-F1-01", type_code: "switch", port_in: null, port_out: "24" },
      { asset_id: "core", name: "SW-CORE", type_code: "switch", port_in: "3", port_out: "1" },
      { asset_id: "fw", name: "Firewall", type_code: "firewall", port_in: "LAN1", port_out: null },
    ] }));
    await flush(5);
    const r = el.querySelector("[data-route]");
    expect(r?.textContent).toContain("SW-F1-01");
    expect(r?.textContent).toContain("SW-CORE พอร์ต 3");
    expect(r?.querySelector("[data-open=fw]")).not.toBeNull();
  });

  it("draws the port map; a free port starts a new cable on it", async () => {
    const ports = Array.from({ length: 8 }, (_, i) => ({ port: String(i + 1), link_id: i === 4 ? "l1" : null, peer_id: i === 4 ? "pc1" : null,
      peer_name: i === 4 ? "PC-ACC-01" : null, peer_port: null, peer_status: i === 4 ? "down" : null }));
    const { el } = tab(true, links({ port_count: 8, ports }));
    await flush(5);
    expect(el.querySelectorAll(".lk-ports [data-port]")).toHaveLength(8);
    expect(el.textContent).toContain("ใช้ 1 / 8");
    const five = el.querySelector<HTMLElement>("[data-port='5']")!;
    expect(five.dataset["used"]).toBe("true");
    expect(five.dataset["status"]).toBe("down");
    el.querySelector<HTMLButtonElement>("[data-port='3']")!.click();
    expect(el.querySelector<HTMLInputElement>("form input[name=port]")?.value).toBe("3");
  });

  it("adds a cable to a device found by search", async () => {
    const { el, calls } = tab(true, links({ links: [] }), [
      ["GET", "/search?q=PC&limit=6", 200, [{ id: "pc2", name: "PC-ACC-02", type_code: "pc", asset_code: null, serial_no: null,
        ip_address: "10.0.0.2", hostname: null, matched: "name", matched_value: "PC", placed: true, floor_id: "f1", floor_level: 1,
        floor_name: "ชั้น 1", room_name: null, start_floor: null }]],
      ["POST", "/links", 201, { id: "l2", version: 1 }],
    ]);
    await flush(5);
    expect(el.textContent).toContain("ยังไม่ได้บันทึกสาย");
    [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "เพิ่มสาย")!.click();
    const form = el.querySelector<HTMLFormElement>("form")!;
    const port = form.querySelector<HTMLInputElement>("input[name=port]")!;
    port.value = "7"; port.dispatchEvent(new Event("input"));
    form.requestSubmit();
    expect(el.querySelector("[role=alert]")?.textContent).toContain("เลือกอุปกรณ์ปลายทาง"); // nothing chosen yet
    const peer = el.querySelector<HTMLInputElement>("input[name=peer]")!;
    peer.value = "PC"; peer.dispatchEvent(new Event("input"));
    await flush(5);
    el.querySelector<HTMLButtonElement>("[data-hit=pc2]")!.click();
    el.querySelector<HTMLFormElement>("form")!.requestSubmit();
    await flush(5);
    const post = calls.find((c) => c.method === "POST" && c.path === "/links");
    expect(post?.body).toEqual({ a_asset_id: "sw1", a_port: "7", b_asset_id: "pc2", b_port: null, medium: "utp", vlan: null, note: "" });
  });

  it("says which device holds the port when it is taken", async () => {
    const { el } = tab(true, links({ links: [] }), [
      ["GET", "/search?q=PC&limit=6", 200, [{ id: "pc2", name: "PC-ACC-02", type_code: "pc", asset_code: null, serial_no: null,
        ip_address: null, hostname: null, matched: "name", matched_value: "PC", placed: false, floor_id: null, floor_level: null,
        floor_name: null, room_name: null, start_floor: null }]],
      ["POST", "/links", 409, { error: { code: "PORT_TAKEN", message: "พอร์ต 5 ของ SW-F1-01 ต่ออยู่กับ PC-ACC-01 แล้ว" } }],
    ]);
    await flush(5);
    [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "เพิ่มสาย")!.click();
    const port = el.querySelector<HTMLInputElement>("input[name=port]")!;
    port.value = "5"; port.dispatchEvent(new Event("input"));
    const peer = el.querySelector<HTMLInputElement>("input[name=peer]")!;
    peer.value = "PC"; peer.dispatchEvent(new Event("input"));
    await flush(5);
    el.querySelector<HTMLButtonElement>("[data-hit=pc2]")!.click();
    el.querySelector<HTMLFormElement>("form")!.requestSubmit();
    await flush(5);
    expect(el.querySelector("[role=alert]")?.textContent).toContain("ต่ออยู่กับ PC-ACC-01");
    expect(el.querySelector("form")).not.toBeNull(); // the form stays, to fix the port
  });

  it("edits from the b end by naming b_port, and stops using a cable on the second click", async () => {
    const { el, calls } = tab(true, links({ links: [side({ end: "b", port: null, peer_port: "5" })] }), [
      ["PATCH", "/links/l1", 200, { id: "l1", version: 2 }],
      ["POST", "/links/l1/remove", 204, null],
    ]);
    await flush(5);
    [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "แก้ไข")!.click();
    const vlan = el.querySelector<HTMLInputElement>("input[name=vlan]")!;
    vlan.value = "20"; vlan.dispatchEvent(new Event("input"));
    el.querySelector<HTMLFormElement>("form")!.requestSubmit();
    await flush(5);
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ version: 1, b_port: null, a_port: "5", medium: "utp", vlan: "20", note: "" });
    el.querySelector<HTMLButtonElement>("[data-remove=l1]")!.click();
    expect(calls.some((c) => c.path === "/links/l1/remove")).toBe(false); // armed, not yet
    el.querySelector<HTMLButtonElement>("[data-remove=l1]")!.click();
    await flush(5);
    expect(calls.find((c) => c.path === "/links/l1/remove")?.body).toEqual({ version: 1 });
  });

  it("sets the port count and lets the drawer know the device changed", async () => {
    const { el, calls, onAssetChanged } = tab(true, links(), [["PUT", "/assets/sw1/ports", 200, { asset_id: "sw1", port_count: 24, version: 4 }]]);
    await flush(5);
    const n = el.querySelector<HTMLInputElement>("input[name=port_count]")!;
    n.value = "24";
    [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "ตั้งจำนวนพอร์ต")!.click();
    await flush(5);
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ port_count: 24 });
    expect(onAssetChanged).toHaveBeenCalled();
  });
});

it("offers a port count only where ports are numbered", async () => {
  server([["GET", "/assets/ap1/links", 200, links({ asset_id: "ap1" })]]);
  const el = createLinksTab({ asset: AP, canEdit: true, onOpen: () => {} });
  document.body.append(el);
  await flush(5);
  expect(el.querySelector("input[name=port_count]")).toBeNull();
});

describe("drawer", () => {
  const types = new Map(TYPES.map((t) => [t.code, t]));
  it("has the tab for network devices and clears the plan's highlight when it closes", async () => {
    server([["GET", "/assets/sw1", 200, SW], ["GET", "/assets/sw1/links", 200, links()]]);
    const onPeers = vi.fn();
    const d = createDrawer({ canEdit: true, types, onClose: () => {}, onSaved: () => {}, onSelect: () => {}, onPeers });
    document.body.replaceChildren(d.el);
    await d.show("sw1", "");
    d.el.querySelector<HTMLButtonElement>('[data-tab="links"]')!.click();
    await flush(5);
    expect(d.el.querySelector("[data-link=l1]")).not.toBeNull();
    expect(onPeers).toHaveBeenLastCalledWith(["pc1"]);
    d.el.querySelector<HTMLButtonElement>('[data-tab="overview"]')!.click();
    expect(onPeers).toHaveBeenLastCalledWith([]);
  });
});
