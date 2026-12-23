import { afterEach, describe, expect, it, vi } from "vitest";
import { setCsrfToken } from "../src/api/client";
import type { Site, SiteTransfer } from "../src/api/sites";
import { EVENT } from "../src/lib/format";
import { createDrawer } from "../src/ui/drawer";
import { destinations, transferDialog, transferList } from "../src/ui/site-transfer";
import { AP, TYPES } from "./fixtures";
import { flush, server } from "./helpers";

afterEach(() => { vi.unstubAllGlobals(); setCsrfToken(null); document.body.replaceChildren(); });

const site = (id: string, o: Partial<Site> = {}): Site => ({ id, version: 1, code: id.toUpperCase(), name: `ไซต์ ${id}`, kind: "construction",
  province_code: null, address: "", lat: null, lon: null, contact_name: "", contact_phone: "", status: "active", opened_on: null,
  closed_on: null, close_reason: "", notes: "", sort: 0, created_at: "", devices: 0, assets: 0, ...o });
const SITES = [site("hq", { kind: "hq" }), site("ry"), site("old", { status: "closed" })];
const slip: SiteTransfer = { id: "t1", no: "TR-2569-0001", from_site_id: "hq", to_site_id: "ry", transfer_on: "2026-11-26", reason: "",
  sender: "", receiver: "", note: "", created_at: "", cancelled_at: null,
  items: [{ asset_id: "a1", from_floor_id: null, from_label: "" }, { asset_id: "a2", from_floor_id: null, from_label: "" }] };

describe("moving devices to another site (ST.4, §38)", () => {
  it("offers only open sites other than where the devices are", () => {
    expect(destinations(SITES, "hq").map((s) => s.id)).toEqual(["ry"]);
    expect(destinations(SITES, "ry").map((s) => s.id)).toEqual(["hq"]);
  });

  it("writes one slip for every picked device and shows its number and PDF", async () => {
    const calls = server([["POST", "/site-transfers", 201, slip]]);
    const onDone = vi.fn();
    const dlg = transferDialog({ from: SITES[0]!, sites: SITES, assetIds: ["a1", "a2"], onDone });
    const to = dlg.querySelector<HTMLSelectElement>("[name=to_site_id]")!;
    expect([...to.options].map((x) => x.value)).toEqual(["", "ry"]);
    to.value = "ry";
    dlg.querySelector<HTMLInputElement>("[name=sender]")!.value = " MANEE SUKSAI ";
    dlg.querySelector<HTMLFormElement>("form")!.requestSubmit();
    await flush(6);
    expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ from_site_id: "hq", to_site_id: "ry", asset_ids: ["a1", "a2"],
      sender: "MANEE SUKSAI" });
    expect(dlg.textContent).toContain("TR-2569-0001");
    expect(dlg.querySelector<HTMLAnchorElement>("[data-act=slip]")?.getAttribute("href")).toContain("/site-transfers/t1/slip.pdf");
    expect(onDone).toHaveBeenCalledWith(slip);
  });

  it("the device drawer offers the move when the page allows it, and names the history event", async () => {
    server([["GET", "/assets/ap1", 200, AP]]);
    const onTransfer = vi.fn();
    const d = createDrawer({ canEdit: true, types: new Map(TYPES.map((t) => [t.code, t])), onClose: () => {}, onSaved: () => {},
      onSelect: () => {}, onTransfer });
    document.body.append(d.el);
    await d.show("ap1", "");
    d.el.querySelector<HTMLButtonElement>("[data-act=transfer-site]")!.click();
    expect(onTransfer).toHaveBeenCalledWith("ap1");
    expect(EVENT["site_transferred"]).toBe("โอนย้ายไซต์");
  });

  it("a live transfer can be cancelled by someone allowed to transfer; a cancelled one cannot", async () => {
    server([["GET", "/site-transfers?site=ry", 200, { items: [slip, { ...slip, id: "t2", no: "TR-2569-0002", cancelled_at: "2026-11-27T00:00:00Z" }], total: 2 }]]);
    const list = transferList({ site: site("ry"), sites: SITES, canTransfer: true, onChange: () => undefined });
    document.body.append(list);
    await flush(4);
    const [live, gone] = [...list.querySelectorAll(".tr-row")];
    expect(live?.querySelector("[data-act=cancel-transfer]")).not.toBeNull();
    expect(gone?.querySelector("[data-act=cancel-transfer]")).toBeNull();
  });
});
