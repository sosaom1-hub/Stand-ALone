import { describe, expect, it } from "vitest";
import { clampToFloor, firstFreeSlot, fromWorld, neighbour, snap } from "../src/lib/edit";
import type { Floor, RackSlot } from "../src/api/types";

const floor: Floor = { id: "f", building_id: "b", level: 1, name: "ชั้น 1", width_m: 24.3, depth_m: 12.2, height_m: 2.7, version: 1 };

describe("edit helpers", () => {
  it("snaps to 5 cm", () => {
    expect(snap(1.234)).toBe(1.25);
    expect(snap(1.224)).toBe(1.2);
    expect(snap(-0.01)).toBe(-0);
  });

  it("converts world back to plan and keeps points on the floor", () => {
    expect(fromWorld(floor, -12.15, -6.1)).toEqual({ x: 0, y: 0 });
    expect(fromWorld(floor, 0, 0)).toEqual({ x: 12.15, y: 6.1 });
    expect(clampToFloor(floor, -3, 50)).toEqual({ x: 0, y: 12.2 });
  });

  it("finds the highest free run that fits", () => {
    expect(firstFreeSlot([[3, 7]], 1)).toBe(7);
    expect(firstFreeSlot([[3, 7]], 2)).toBe(6);
    expect(firstFreeSlot([[10, 10], [3, 7]], 2)).toBe(6);  // top run too small
    expect(firstFreeSlot([[3, 4]], 3)).toBeNull();
  });

  it("finds the neighbour above or below in a rack", () => {
    const slots: RackSlot[] = [
      { asset_id: "a", name: "A", type_code: "switch", u_start: 9, u_height: 1 },
      { asset_id: "b", name: "B", type_code: "switch", u_start: 8, u_height: 1 },
      { asset_id: "c", name: "C", type_code: "ups", u_start: 1, u_height: 2 },
    ];
    expect(neighbour(slots, "b", "up")?.asset_id).toBe("a");
    expect(neighbour(slots, "b", "down")?.asset_id).toBe("c");
    expect(neighbour(slots, "a", "up")).toBeNull();
    expect(neighbour(slots, "c", "down")).toBeNull();
  });
});
