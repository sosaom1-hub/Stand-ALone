import { describe, expect, it } from "vitest";
import type { AssetRow } from "../src/api/assets";
import type { Asset, Fixture, Placement } from "../src/api/types";
import { DEVICE_GROUPS, copyBody, groupOf, restoreBody, searchTypes, wallBlocks, waitingFirst } from "../src/lib/device-place";
import { TYPES } from "./fixtures";

const wall: Fixture = { id: "w", floor_id: "f1", room_id: null, kind: "wall", x_m: 5, y_m: 5, z_m: 0, w_m: 4, d_m: 0.1, h_m: 2.7,
  rotation_deg: 0, props: {}, version: 1 };
const type = (code: string) => TYPES.find((t) => t.code === code)!;

describe("IT devices in the arrange panel (P6.15)", () => {
  it("every type lands in exactly one group, racks and switches together", () => {
    expect(DEVICE_GROUPS.map((g) => g.id)).toEqual(["network", "endpoints", "wireless", "other"]);
    expect(groupOf("rack")).toBe("network");
    expect(groupOf("switch")).toBe("network");
    expect(groupOf("pc")).toBe("endpoints");
    expect(groupOf("access_point")).toBe("wireless");
    expect(groupOf("drone")).toBe("other");
  });

  it("searches types in Thai, English or code, within a group, active ones only", () => {
    const codes = (q: string, g?: Parameters<typeof searchTypes>[2]) => searchTypes(TYPES, q, g).map((t) => t.code);
    expect(codes("สวิตช์")).toEqual(["switch"]);
    expect(codes("access")).toEqual(["access_point"]);
    expect(codes("", "wireless")).toContain("access_point");
    expect(codes("", "wireless")).not.toContain("pc");
    expect(searchTypes([{ ...type("pc"), is_active: false }], "")).toEqual([]);
  });

  it("a device on the floor may not stand in a wall; ceiling gear hangs above it", () => {
    expect(wallBlocks(type("pc"), 5, 5.1, [wall])).toBe(true);
    expect(wallBlocks(type("pc"), 5, 7, [wall])).toBe(false);
    expect(wallBlocks(type("access_point"), 5, 5, [wall])).toBe(false);
  });

  it("can put a placement back exactly as it was (undo)", () => {
    const base: Placement = { asset_id: "a", mode: "floor", floor_id: "f1", room_id: "r1", room_name: "x", x_m: 2, y_m: 3, z_m: 0.75,
      rotation_deg: 90, mount: "desk", container_id: null, u_start: null, u_height: null, local_x_m: null, local_y_m: null,
      local_z_m: null, version: 4 };
    expect(restoreBody(base)).toEqual({ mode: "floor", floor_id: "f1", x_m: 2, y_m: 3, z_m: 0.75, rotation_deg: 90, mount: "desk" });
    expect(restoreBody({ ...base, mode: "rack_u", container_id: "r", u_start: 9, u_height: 2 }))
      .toEqual({ mode: "rack_u", container_id: "r", u_start: 9, u_height: 2 });
    expect(restoreBody({ ...base, mode: "unplaced" })).toEqual({ mode: "unplaced" });
  });

  it("a copy keeps type, maker and model, never the codes that must be unique", () => {
    const a = { id: "a", name: "PC บัญชี", type_code: "pc", vendor: "Dell", model: "OptiPlex", lifecycle: "in_use", is_asset: true,
      asset_code: "AS-001", serial_no: "SN1", ip_address: "10.0.0.5", mac_address: "aa:bb", hostname: "acc-pc" } as unknown as Asset;
    const b = copyBody(a);
    expect(b).toEqual({ name: "PC บัญชี (สำเนา)", type_code: "pc", vendor: "Dell", model: "OptiPlex", lifecycle: "in_use", is_asset: true });
  });

  it("a copy of a copier is a copier too (its look is copied)", () => {
    const a = { id: "a", name: "Apeos", type_code: "printer", vendor: "Fujifilm", model: "C3070", lifecycle: "in_use", is_asset: true,
      look: "mfp" } as unknown as Asset;
    expect(copyBody(a)).toMatchObject({ type_code: "printer", look: "mfp" });
  });

  it("devices waiting for this floor come first, then by name", () => {
    const r = (name: string, start_floor: number | null) => ({ name, start_floor }) as AssetRow;
    expect(waitingFirst([r("ข", null), r("ง", 1), r("ค", 2), r("ก", null)], 1).map((x) => x.name))
      .toEqual(["ง", "ก", "ข", "ค"]);
  });
});
