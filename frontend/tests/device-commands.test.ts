import { describe, expect, it, vi } from "vitest";
import type { Asset, Placement } from "../src/api/types";
import { type DeviceApi, DeviceCommands } from "../src/ui/device-commands";
import { History } from "../src/plan2d/history";

const P = (o: Partial<Placement> = {}): Placement => ({ asset_id: "a", mode: "floor", floor_id: "f1", room_id: null, room_name: null,
  x_m: 2, y_m: 3, z_m: 0, rotation_deg: 0, mount: "floor", container_id: null, u_start: null, u_height: null, local_x_m: null,
  local_y_m: null, local_z_m: null, version: 1, ...o });

function fake() {
  let ver = 1;
  let n = 0;
  const api: DeviceApi = {
    placement: vi.fn(async () => P({ version: ver })),
    place: vi.fn(async (_id: string, body: Record<string, unknown>) => { ver = (body["version"] as number) + 1; return P({ version: ver }); }),
    asset: vi.fn(async (id: string) => ({ id, version: 3 }) as Asset),
    createAsset: vi.fn(async (b: Record<string, unknown>) => ({ id: `new${++n}`, version: 0, ...b }) as unknown as Asset),
    deleteAsset: vi.fn(async () => undefined),
  };
  return { api, h: new History(), setVer: (v: number) => { ver = v; } };
}

describe("device moves that can be undone (P6.15)", () => {
  it("a move undoes back to where it was, with the version the server has by then", async () => {
    const { api, h } = fake();
    const cmd = new DeviceCommands(api, h);
    await cmd.place("a", P(), { mode: "floor", floor_id: "f1", x_m: 5, y_m: 5, z_m: 0, rotation_deg: 0, mount: "floor" }, "ย้าย PC");
    expect(api.place).toHaveBeenLastCalledWith("a", expect.objectContaining({ x_m: 5, version: 1 }));
    expect(await h.undo()).toBe("ย้าย PC");
    expect(api.place).toHaveBeenLastCalledWith("a", { mode: "floor", floor_id: "f1", x_m: 2, y_m: 3, z_m: 0, rotation_deg: 0, mount: "floor", version: 2 });
    await h.redo();
    expect(api.place).toHaveBeenLastCalledWith("a", expect.objectContaining({ x_m: 5, version: 3 }));
  });

  it("taking a device off the plan comes back with Ctrl+Z", async () => {
    const { api, h } = fake();
    const cmd = new DeviceCommands(api, h);
    await cmd.place("a", P({ rotation_deg: 90 }), { mode: "unplaced" }, "เอา PC ออกจากผัง");
    expect(api.place).toHaveBeenLastCalledWith("a", { mode: "unplaced", version: 1 });
    await h.undo();
    expect(api.place).toHaveBeenLastCalledWith("a", expect.objectContaining({ mode: "floor", rotation_deg: 90 }));
  });

  it("a new device is created and placed; undo removes it (soft delete, with a reason), redo makes it again", async () => {
    const { api, h } = fake();
    const cmd = new DeviceCommands(api, h);
    const made = await cmd.create({ name: "PC ใหม่", type_code: "pc" }, { mode: "floor", floor_id: "f1", x_m: 1, y_m: 1 }, "เพิ่ม PC");
    expect(made.id).toBe("new1");
    expect(api.place).toHaveBeenLastCalledWith("new1", { mode: "floor", floor_id: "f1", x_m: 1, y_m: 1, version: 0 });
    await h.undo();
    expect(api.deleteAsset).toHaveBeenCalledWith("new1", 3, expect.stringContaining("เลิกทำ"));
    await h.redo();
    expect(api.createAsset).toHaveBeenCalledTimes(2);
    expect(api.place).toHaveBeenLastCalledWith("new2", expect.objectContaining({ version: 0 }));
    await h.undo();
    expect(api.deleteAsset).toHaveBeenLastCalledWith("new2", 3, expect.any(String)); // follows the new id
  });

  it("a failed save leaves nothing to undo", async () => {
    const { api, h } = fake();
    (api.place as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("409"));
    const cmd = new DeviceCommands(api, h);
    await expect(cmd.place("a", P(), { mode: "unplaced" }, "x")).rejects.toThrow();
    expect(h.canUndo).toBe(false);
  });
});
