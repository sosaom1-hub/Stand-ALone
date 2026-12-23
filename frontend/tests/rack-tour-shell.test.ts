import { afterEach, describe, expect, it, vi } from "vitest";
import { start } from "../src/app";
import type { FloorDetail } from "../src/api/types";
import { FLOOR, TYPES } from "./fixtures";
import { PERMS, flush, server } from "./helpers";

const me = { user: { id: "1", username: "somchai", display_name: "สมชาย", email: null, role: "it_operator",
  is_active: true, must_change_password: false, last_login_at: null }, csrf_token: "c", permissions: PERMS["it_operator"] ?? [] };
const buildings = [{ id: "b1", code: "HQ", name: "สำนักงานใหญ่", floors: [FLOOR.floor] }];

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

async function boot(view: "2d" | "3d", floor: FloorDetail = FLOOR): Promise<HTMLElement> {
  localStorage.setItem("itops.view", view);
  server([["GET", "/auth/me", 200, me], ["GET", "/buildings", 200, buildings], ["GET", "/asset-types", 200, TYPES],
    ["GET", "/floors/f1", 200, floor]]);
  document.body.replaceChildren();
  const el = document.createElement("div");
  document.body.append(el);
  await start(el);
  await flush(5);
  return el;
}

describe("go-to-rack, tour and cold air in the 3D toolbar (SPEC §18.5)", () => {
  it("shows a button per rack, by its label when it has one, only in 3D", async () => {
    const el = await boot("3d", { ...FLOOR, rack_labels: { rack: { title: "Main Server Rack", subtitle: "ตู้หลัก" } } });
    const group = el.querySelector<HTMLElement>(".rack-tour")!;
    expect(group.hidden).toBe(false);
    expect([...group.querySelectorAll("button[data-rack]")].map((b) => b.textContent)).toEqual(["Main Server Rack"]);
    el.querySelector<HTMLButtonElement>("#view-2d")!.click();
    await flush();
    expect(group.hidden).toBe(true);
  });

  it("offers the cold-air effect only on a floor with an A/C", async () => {
    const plain = await boot("3d");
    expect(plain.querySelector<HTMLElement>("#effects")!.hidden).toBe(true);
    const ac = { ...FLOOR.assets[0]!, asset: { ...FLOOR.assets[0]!.asset, id: "fcu", name: "FCU-1", type_code: "aircon" } };
    const el = await boot("3d", { ...FLOOR, assets: [...FLOOR.assets, ac] });
    const btn = el.querySelector<HTMLButtonElement>("#effects")!;
    expect(btn.hidden).toBe(false);
    expect(btn.getAttribute("aria-pressed")).toBe("true");
  });
});


