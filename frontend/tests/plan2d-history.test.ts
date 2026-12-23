import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/api/client";
import type { Fixture, Room } from "../src/api/types";
import { PlanCommands, type PlanApi } from "../src/plan2d/commands";
import { History } from "../src/plan2d/history";

const room = (p: Partial<Room> = {}): Room => ({
  id: "r1", floor_id: "f1", name: "ห้อง A", kind: "office", polygon: [[0, 0], [2, 0], [2, 2], [0, 2]],
  color: null, label_th: null, label_en: null, label_x_m: null, label_y_m: null, version: 1, ...p,
});
const fixture = (p: Partial<Fixture> = {}): Fixture => ({
  id: "x1", floor_id: "f1", room_id: null, kind: "wall", x_m: 1, y_m: 1, z_m: 0, w_m: 2, d_m: 0.1, h_m: 2.7,
  rotation_deg: 0, props: {}, version: 1, ...p,
});

/** In-memory backend that behaves like the real one: new ids on create, version bumps, 409 on stale. */
function fakeApi() {
  const rooms = new Map<string, Room>();
  const fixtures = new Map<string, Fixture>();
  let n = 0;
  const conflict = () => new ApiError(409, "VERSION_CONFLICT", "มีผู้อื่นแก้ไขข้อมูลนี้ไปก่อนแล้ว");
  const api: PlanApi = {
    createRoom: vi.fn(async (b) => { const r = { ...room(), ...b, id: "r-new" + ++n, version: 1 } as Room; rooms.set(r.id, r); return r; }),
    updateRoom: vi.fn(async (id, b) => {
      const r = rooms.get(id); if (!r) throw new ApiError(404, "NOT_FOUND", "x");
      if (r.version !== b.version) throw conflict();
      const u = { ...r, ...b, version: r.version + 1 } as Room; rooms.set(id, u); return u;
    }),
    deleteRoom: vi.fn(async (id, version) => {
      const r = rooms.get(id); if (!r) throw new ApiError(404, "NOT_FOUND", "x");
      if (r.version !== version) throw conflict(); rooms.delete(id);
    }),
    createFixture: vi.fn(async (b) => { const f = { ...fixture(), ...b, id: "x-new" + ++n, version: 1 } as Fixture; fixtures.set(f.id, f); return f; }),
    updateFixture: vi.fn(async (id, b) => {
      const f = fixtures.get(id); if (!f) throw new ApiError(404, "NOT_FOUND", "x");
      if (f.version !== b.version) throw conflict();
      const u = { ...f, ...b, version: f.version + 1 } as Fixture; fixtures.set(id, u); return u;
    }),
    deleteFixture: vi.fn(async (id, version) => {
      const f = fixtures.get(id); if (!f) throw new ApiError(404, "NOT_FOUND", "x");
      if (f.version !== version) throw conflict(); fixtures.delete(id);
    }),
  };
  return { api, rooms, fixtures };
}

function setup() {
  const be = fakeApi();
  const history = new History();
  const cmd = new PlanCommands(be.api, history);
  return { ...be, history, cmd };
}

describe("History", () => {
  it("undo/redo walk the stack and a new action clears redo", async () => {
    const h = new History();
    const log: string[] = [];
    const op = (s: string) => ({ label: s, undo: async () => void log.push("undo " + s), redo: async () => void log.push("redo " + s) });
    h.push(op("a")); h.push(op("b"));
    expect(h.canUndo).toBe(true);
    expect(await h.undo()).toBe("b");
    expect(await h.redo()).toBe("b");
    await h.undo();
    h.push(op("c"));
    expect(h.canRedo).toBe(false);
    expect(log).toEqual(["undo b", "redo b", "undo b"]);
  });

  it("keeps at most 50 steps", () => {
    const h = new History();
    for (let i = 0; i < 60; i++) h.push({ label: String(i), undo: async () => {}, redo: async () => {} });
    expect(h.size).toBe(50);
  });

  it("a failed undo drops that step (the data changed under us) and rethrows", async () => {
    const h = new History();
    h.push({ label: "ok", undo: async () => {}, redo: async () => {} });
    h.push({ label: "bad", undo: async () => { throw new Error("409"); }, redo: async () => {} });
    await expect(h.undo()).rejects.toThrow("409");
    expect(h.canRedo).toBe(false);
    expect(h.size).toBe(1);
  });

  it("ignores undo while another step is running", async () => {
    const h = new History();
    let release!: () => void;
    h.push({ label: "slow", undo: () => new Promise<void>((r) => { release = r; }), redo: async () => {} });
    const first = h.undo();
    expect(await h.undo()).toBeNull();
    release();
    expect(await first).toBe("slow");
  });
});

describe("PlanCommands", () => {
  it("create → undo deletes → redo recreates and later steps follow the new id", async () => {
    const { cmd, history, rooms } = setup();
    const r = await cmd.createRoom({ floor_id: "f1", name: "ห้อง A", kind: "office", polygon: [[0, 0], [2, 0], [2, 2]] });
    await cmd.updateRoom(r, { name: "ห้อง B" });
    await history.undo(); // rename
    await history.undo(); // create
    expect(rooms.size).toBe(0);
    await history.redo(); // create again → new id
    await history.redo(); // rename must hit the new id
    const [only] = [...rooms.values()];
    expect(only?.name).toBe("ห้อง B");
    expect(only?.id).not.toBe(r.id);
    expect(cmd.currentId(r.id)).toBe(only?.id);
  });

  it("update stores only the changed fields and undo restores them", async () => {
    const { cmd, history, fixtures, api } = setup();
    fixtures.set("x1", fixture());
    await cmd.updateFixture(fixture(), { x_m: 5, rotation_deg: 90 });
    expect(fixtures.get("x1")).toMatchObject({ x_m: 5, rotation_deg: 90, version: 2 });
    expect(api.updateFixture).toHaveBeenLastCalledWith("x1", { version: 1, x_m: 5, rotation_deg: 90 });
    await history.undo();
    expect(fixtures.get("x1")).toMatchObject({ x_m: 1, rotation_deg: 0, version: 3 });
    expect(api.updateFixture).toHaveBeenLastCalledWith("x1", { version: 2, x_m: 1, rotation_deg: 0 });
  });

  it("delete → undo brings the object back with all its fields", async () => {
    const { cmd, history, fixtures } = setup();
    const f = fixture({ kind: "desk", props: { label: "เคาน์เตอร์" } });
    fixtures.set("x1", f);
    await cmd.deleteFixture(f);
    expect(fixtures.size).toBe(0);
    await history.undo();
    const [back] = [...fixtures.values()];
    expect(back).toMatchObject({ kind: "desk", x_m: 1, w_m: 2, props: { label: "เคาน์เตอร์" } });
    await history.redo();
    expect(fixtures.size).toBe(0);
  });

  it("a conflict while acting is not recorded", async () => {
    const { cmd, history, fixtures } = setup();
    fixtures.set("x1", fixture({ version: 7 }));
    await expect(cmd.updateFixture(fixture({ version: 1 }), { x_m: 9 })).rejects.toThrow(ApiError);
    expect(history.canUndo).toBe(false);
  });

  it("sync() picks up versions changed elsewhere so undo still works", async () => {
    const { cmd, history, rooms } = setup();
    rooms.set("r1", room());
    await cmd.updateRoom(room(), { name: "ใหม่" });
    rooms.set("r1", { ...rooms.get("r1")!, color: "#ffffff", version: 5 }); // edited in another panel
    cmd.sync({ rooms: [rooms.get("r1")!], fixtures: [] });
    await history.undo();
    expect(rooms.get("r1")).toMatchObject({ name: "ห้อง A", color: "#ffffff" });
  });
});

describe("one queue for the arrange mode (P6.15)", () => {
  it("runs actions in order, each after the one before has finished, and a failure doesn't stop the line", async () => {
    const h = new History();
    const seen: string[] = [];
    let release: () => void = () => undefined;
    void h.serial(() => new Promise<void>((r) => { release = () => { seen.push("delete"); r(); }; }));
    void h.serial(async () => { throw new Error("409"); });
    const last = h.serial(async () => { seen.push("undo"); });
    await Promise.resolve();
    expect(seen).toEqual([]); // undo waits for the delete still saving
    release();
    await last;
    expect(seen).toEqual(["delete", "undo"]);
  });
});
