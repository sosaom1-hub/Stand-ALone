import { afterEach, describe, expect, it, vi } from "vitest";
import { setCsrfToken } from "../src/api/client";
import { createDrawer } from "../src/ui/drawer";
import { AP, TYPES } from "./fixtures";
import { flush, server } from "./helpers";

const types = new Map(TYPES.map((t) => [t.code, t]));
afterEach(() => { vi.unstubAllGlobals(); setCsrfToken(null); });

function open(canEdit: boolean, routes: Parameters<typeof server>[0], extra: { canRevert?: boolean } = {}) {
  const calls = server(routes);
  const onSaved = vi.fn();
  const d = createDrawer({ canEdit, types, onClose: () => {}, onSaved, onSelect: () => {}, ...extra });
  document.body.replaceChildren(d.el);
  return { d, calls, onSaved };
}

describe("detail drawer", () => {
  it("shows the asset with location; notes are text, not HTML", async () => {
    const { d } = open(true, [["GET", "/assets/ap1", 200, AP]]);
    await d.show("ap1", "ชั้น 1 · พื้นที่ส่วนกลาง");
    expect(d.el.querySelector("h2")?.textContent).toBe("Aruba AP #1");
    expect(d.el.textContent).toContain("ชั้น 1 · พื้นที่ส่วนกลาง");
    expect(d.el.textContent).toContain("192.0.2.21");
    expect(d.el.querySelector("b")?.textContent).not.toBe("ห้ามถอด");
    expect(d.el.textContent).toContain("<b>ห้ามถอด</b>");
  });

  it("UX.2: the seed note has a เติมข้อมูล button that opens the edit form on the first empty field", async () => {
    const seed = "ข้อมูลตั้งต้นจากแบบชั้น 2 — กรุณาเติมรหัสทรัพย์สิน/รุ่น/SN/IP";
    const { d } = open(true, [["GET", "/assets/ap1", 200, { ...AP, notes: seed, asset_code: "EQ-1", model: null, serial_no: null }]]);
    await d.show("ap1", "");
    const fill = d.el.querySelector<HTMLButtonElement>("[data-act=fill-seed]")!;
    expect(fill.textContent).toContain("เติมข้อมูล");
    fill.click();
    expect(d.el.querySelector('[data-tab="asset"]')?.getAttribute("aria-selected")).toBe("true");
    expect(d.el.querySelector("#asset-form")).not.toBeNull();
    expect(document.activeElement?.getAttribute("name")).toBe("model");
    const viewer = open(false, [["GET", "/assets/ap1", 200, { ...AP, notes: seed }]]);
    await viewer.d.show("ap1", "");
    expect(viewer.d.el.querySelector("[data-act=fill-seed]")).toBeNull();
    const own = open(true, [["GET", "/assets/ap1", 200, AP]]); // a note someone wrote: no button
    await own.d.show("ap1", "");
    expect(own.d.el.querySelector("[data-act=fill-seed]")).toBeNull();
  });

  it("UX.28: แก้ไขข้อมูล sits on the drawer header for editors, from any tab", async () => {
    const { d } = open(true, [["GET", "/assets/ap1", 200, AP]]);
    await d.show("ap1", "");
    const pen = d.el.querySelector<HTMLButtonElement>(".dh [data-act=edit-head]")!;
    expect(pen.getAttribute("aria-label")).toBe("แก้ไขข้อมูล");
    pen.click();
    expect(d.el.querySelector("#asset-form")).not.toBeNull();
    expect(document.activeElement?.getAttribute("name")).toBe("name");
    expect(d.el.querySelector(".dh [data-act=edit-head]")).toBeNull(); // already editing
    const viewer = open(false, [["GET", "/assets/ap1", 200, AP]]);
    await viewer.d.show("ap1", "");
    expect(viewer.d.el.querySelector("[data-act=edit-head]")).toBeNull();
  });

  it("viewers get no edit button", async () => {
    const { d } = open(false, [["GET", "/assets/ap1", 200, AP]]);
    await d.show("ap1", "");
    d.el.querySelector<HTMLButtonElement>('[data-tab="asset"]')!.click();
    expect(d.el.querySelector("#edit-asset")).toBeNull();
  });

  it("saves only changed fields with the version", async () => {
    const { d, calls, onSaved } = open(true, [
      ["GET", "/assets/ap1", 200, AP],
      ["PATCH", "/assets/ap1", 200, { ...AP, model: "AP-535", version: 4 }],
    ]);
    setCsrfToken("t");
    await d.show("ap1", "");
    d.el.querySelector<HTMLButtonElement>('[data-tab="asset"]')!.click();
    d.el.querySelector<HTMLButtonElement>("#edit-asset")!.click();
    const form = d.el.querySelector<HTMLFormElement>("form#asset-form")!;
    (form.elements.namedItem("model") as HTMLInputElement).value = "AP-535";
    form.requestSubmit();
    await flush();
    const patch = calls.find((c) => c.method === "PATCH")!;
    expect(patch.body).toEqual({ version: 3, model: "AP-535" });
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ model: "AP-535" }));
    expect(d.el.textContent).toContain("AP-535");
  });


  it("explains a conflict and shows the other person's version", async () => {
    const current = { ...AP, model: "AP-999", version: 5 };
    const { d } = open(true, [
      ["GET", "/assets/ap1", 200, AP],
      ["PATCH", "/assets/ap1", 409, { error: { code: "VERSION_CONFLICT", message: "มีผู้อื่นแก้ไขอุปกรณ์นี้ไปก่อนแล้ว", details: { current } } }],
    ]);
    await d.show("ap1", "");
    d.el.querySelector<HTMLButtonElement>('[data-tab="asset"]')!.click();
    d.el.querySelector<HTMLButtonElement>("#edit-asset")!.click();
    const form = d.el.querySelector<HTMLFormElement>("form#asset-form")!;
    (form.elements.namedItem("model") as HTMLInputElement).value = "AP-535";
    form.requestSubmit();
    await flush();
    expect(d.el.querySelector("[role=alert]")?.textContent).toContain("มีผู้อื่นแก้ไข");
    expect(d.el.textContent).toContain("AP-999");
  });

  it("shows rack slots and free space for a rack", async () => {
    const rack = { ...AP, id: "rack", name: "ตู้ Rack 9U", type_code: "rack" };
    const { d } = open(true, [
      ["GET", "/assets/rack", 200, rack],
      ["GET", "/racks/rack", 200, { asset: rack, u_capacity: 9, used_u: 4, free: [[3, 7]], contents: [],
        slots: [{ asset_id: "sw1", name: "Cisco Switch #1", type_code: "switch", u_start: 9, u_height: 1 },
                { asset_id: "ups", name: "UPS", type_code: "ups", u_start: 1, u_height: 2 }] }],
    ]);
    await d.show("rack", "");
    await flush();
    const text = d.el.textContent ?? "";
    expect(text).toContain("ใช้ 4/9 U");
    expect(text).toContain("U9");
    expect(text).toContain("ว่าง U3–U7");
    expect(text).toContain("U1–U2");
  });

  it("lists history in Thai", async () => {
    const { d } = open(true, [
      ["GET", "/assets/ap1", 200, AP],
      ["GET", "/assets/ap1/events", 200, [
        { id: "e2", at: "2026-11-10T07:00:00Z", kind: "moved", before: { x_m: 12 }, after: { x_m: 2 }, reason: null,
          user: { id: "u", username: "somchai", display_name: "สมชาย" } },
        { id: "e1", at: "2026-11-10T06:00:00Z", kind: "imported", before: null, after: null, reason: "ข้อมูลตั้งต้น", user: null }]],
    ]);
    await d.show("ap1", "");
    d.el.querySelector<HTMLButtonElement>('[data-tab="history"]')!.click();
    await flush();
    const items = [...d.el.querySelectorAll(".ev")].map((e) => e.textContent ?? "");
    expect(items[0]).toContain("ย้ายตำแหน่ง");
    expect(items[0]).toContain("สมชาย");
    expect(items[1]).toContain("ข้อมูลตั้งต้น");
  });

  it("history shows revisions with before → after, and a revert reloads the asset (SPEC §16.11)", async () => {
    const revs = { items: [{ id: 5, at: "2026-11-11T07:30:00Z", user_id: "u", user_name: "สมชาย", request_id: "r", entity: "asset",
      entity_id: "ap1", action: "update", before: { vendor: "Dell" }, after: { vendor: "Aruba" }, reverts_id: null, reverted_by: null,
      changed: ["vendor"], label: "AP", revertible: true }], total: 1, page: 1, page_size: 50 };
    const { d, calls } = open(true, [
      ["GET", "/assets/ap1", 200, AP],
      ["GET", "/assets/ap1/events", 200, []],
      ["GET", "/revisions?entity_id=ap1&page_size=50", 200, revs],
      ["POST", "/revisions/5/revert", 200, { revision_id: 6 }],
    ], { canRevert: true });
    await d.show("ap1", "");
    d.el.querySelector<HTMLButtonElement>('[data-tab="history"]')!.click();
    await flush();
    const row = d.el.querySelector<HTMLElement>('[data-rev="5"]')!;
    expect(row.querySelector(".before")?.textContent).toBe("Dell");
    expect(row.querySelector(".after")?.textContent).toBe("Aruba");
    const b = row.querySelector<HTMLButtonElement>('[data-act="revert"]')!;
    b.click(); b.click();
    await flush(6);
    expect(calls.filter((c) => c.path === "/assets/ap1").length).toBe(2); // asset read again after the revert
    expect(d.el.querySelector('[data-tab="history"]')?.getAttribute("aria-selected")).toBe("true");
  });

  it("shows live monitoring status in the overview without a re-render", async () => {
    const { d } = open(true, [["GET", "/assets/ap1", 200, AP]]);
    await d.show("ap1", "");
    d.setStatus({ asset_id: "ap1", status: "down", since: "2026-11-11T02:00:00Z", last_check_at: null, reason: "ping: ไม่ตอบ 3 ครั้งติดกัน" });
    const row = d.el.querySelector("[data-status]")!;
    expect(row.textContent).toContain("ล่ม");
    expect(row.textContent).toContain("ไม่ตอบ 3 ครั้งติดกัน");
    const h2 = d.el.querySelector("h2");
    d.setStatus({ asset_id: "ap1", status: "ok", since: null, last_check_at: null, reason: "ping: ตอบปกติ 3 ms" });
    expect(d.el.querySelector("h2")).toBe(h2); // same nodes: a form being typed in is not wiped
    expect(d.el.querySelector("[data-status]")?.textContent).toContain("ปกติ");
  });

  it("a printer's 3D look is chosen in the asset form (CR.4); other types have no such choice", async () => {
    const PR = { ...AP, id: "pr1", name: "Printer โซนบัญชี", type_code: "printer", look: null };
    const { d, calls } = open(true, [["GET", "/assets/pr1", 200, PR], ["PATCH", "/assets/pr1", 200, { ...PR, look: "mfp", version: 4 }],
      ["GET", "/assets/ap1", 200, AP]]);
    setCsrfToken("t");
    await d.show("pr1", "");
    d.el.querySelector<HTMLButtonElement>('[data-tab="asset"]')!.click();
    expect(d.el.textContent).toContain("รูปลักษณ์ 3D");
    d.el.querySelector<HTMLButtonElement>("#edit-asset")!.click();
    const form = d.el.querySelector<HTMLFormElement>("form#asset-form")!;
    const pick = form.elements.namedItem("look") as HTMLSelectElement;
    expect([...pick.options].map((o) => o.value)).toEqual(["", "standard", "mfp"]);
    pick.value = "mfp";
    form.requestSubmit();
    await flush();
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ version: 3, look: "mfp" });

    await d.show("ap1", "");
    d.el.querySelector<HTMLButtonElement>('[data-tab="asset"]')!.click();
    expect(d.el.textContent).not.toContain("รูปลักษณ์ 3D");
    d.el.querySelector<HTMLButtonElement>("#edit-asset")!.click();
    expect(d.el.querySelector("form#asset-form select[name=look]")).toBeNull();
  });

  it("editors print this device's QR label from the asset tab (Task 17); viewers can't", async () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:x"), revokeObjectURL: vi.fn() }));
    const { d, calls } = open(true, [["GET", "/assets/ap1", 200, AP], ["GET", "/labels?ids=ap1", 200, {}]]);
    await d.show("ap1", "");
    d.el.querySelector<HTMLButtonElement>('[data-tab="asset"]')!.click();
    d.el.querySelector<HTMLButtonElement>("#asset-label")!.click();
    await flush();
    expect(calls.some((c) => c.path === "/labels?ids=ap1")).toBe(true);
    const viewer = open(false, [["GET", "/assets/ap1", 200, AP]]);
    await viewer.d.show("ap1", "");
    viewer.d.el.querySelector<HTMLButtonElement>('[data-tab="asset"]')!.click();
    expect(viewer.d.el.querySelector("#asset-label")).toBeNull();
  });
});
