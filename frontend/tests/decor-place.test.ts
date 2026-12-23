import { describe, expect, it } from "vitest";
import type { Fixture } from "../src/api/types";
import { decorBody, duplicateBody, freeSpot, overlapsWall } from "../src/lib/decor-place";
import { byId } from "../src/scene/decor/catalog";
import { FLOOR } from "./fixtures";

const floor = FLOOR.floor;
const fx = (o: Partial<Fixture>): Fixture => ({ id: "w", floor_id: "f1", room_id: null, kind: "wall", x_m: 5, y_m: 5, z_m: 0,
  w_m: 4, d_m: 0.1, h_m: 2.7, rotation_deg: 0, props: {}, version: 1, ...o });

describe("placing decor from the catalog (SPEC §16.12)", () => {
  it("saves the catalog size, kind and model, snapped to 5 cm", () => {
    const plant = byId("plant-tall")!;
    const b = decorBody(plant, floor, 2.33, 3.071);
    expect(b).toMatchObject({ floor_id: floor.id, kind: "decor", x_m: 2.35, y_m: 3.05, z_m: 0, w_m: 0.5, d_m: 0.5, h_m: 1.6,
      rotation_deg: 0, props: { model: "plant-tall" } });
    expect(decorBody(byId("desk-l")!, floor, 1, 1).kind).toBe("desk"); // still a surface for devices
  });

  it("keeps the point on the floor, and hangs wall and ceiling items at their height", () => {
    const b = decorBody(byId("sofa")!, floor, -3, floor.depth_m + 9);
    expect([b.x_m, b.y_m]).toEqual([0, floor.depth_m]);
    expect(decorBody(byId("clock")!, floor, 1, 1).z_m).toBeGreaterThan(1.5);
    expect(decorBody(byId("plant-hanging")!, floor, 1, 1).z_m).toBeGreaterThan(1.5);
  });

  it("tells when a footprint sits on a wall, a partition or a column — not on a desk, and not when only touching", () => {
    const wall = fx({});
    const on = { x_m: 5, y_m: 5.2, w_m: 0.5, d_m: 0.5, rotation_deg: 0 };
    expect(overlapsWall(on, [wall])).toBe(true);
    expect(overlapsWall({ ...on, y_m: 5.3 }, [wall])).toBe(false); // edge at 5.05 touches the wall face at 5.05
    expect(overlapsWall(on, [fx({ kind: "desk" })])).toBe(false);
    expect(overlapsWall(on, [fx({ kind: "partition" })])).toBe(true);
    expect(overlapsWall({ ...on, x_m: 7.5 }, [wall])).toBe(false); // past the wall's end
    // a wall turned 90°: the long side now runs along y
    expect(overlapsWall({ ...on, x_m: 5, y_m: 6.5 }, [fx({ rotation_deg: 90 })])).toBe(true);
    expect(overlapsWall({ ...on, x_m: 6, y_m: 6.5 }, [fx({ rotation_deg: 90 })])).toBe(false);
    // a box turned 45° reaches further than its axis-aligned self
    expect(overlapsWall({ x_m: 5, y_m: 5.42, w_m: 0.6, d_m: 0.6, rotation_deg: 0 }, [wall])).toBe(false);
    expect(overlapsWall({ x_m: 5, y_m: 5.42, w_m: 0.6, d_m: 0.6, rotation_deg: 45 }, [wall])).toBe(true);
  });

  it("duplicates beside the original, staying on the floor", () => {
    const plant = fx({ id: "p", kind: "decor", x_m: 2, y_m: 2, w_m: 0.5, d_m: 0.5, h_m: 1.6, rotation_deg: 90,
      props: { model: "plant-tall", color: "#2f855a" } });
    const d = duplicateBody(plant, floor);
    expect(d).toMatchObject({ kind: "decor", x_m: 2.5, y_m: 2.5, rotation_deg: 90, props: { model: "plant-tall", color: "#2f855a" } });
    expect(d).not.toHaveProperty("id");
    const edge = duplicateBody({ ...plant, x_m: floor.width_m - 0.1, y_m: floor.depth_m - 0.1 }, floor);
    expect(edge.x_m).toBeLessThan(floor.width_m);
    expect(edge.y_m).toBeLessThan(floor.depth_m);
  });

  it("a click puts the item at the middle, or the nearest spot clear of walls", () => {
    const plant = byId("plant-tall")!;
    expect(freeSpot(plant, floor, [], 5, 5)).toEqual({ x: 5, y: 5 });
    const p = freeSpot(plant, floor, [fx({})], 5, 5)!;
    expect(overlapsWall({ x_m: p.x, y_m: p.y, w_m: 0.5, d_m: 0.5, rotation_deg: 0 }, [fx({})])).toBe(false);
    expect(Math.hypot(p.x - 5, p.y - 5)).toBeLessThanOrEqual(0.5 + 1e-9);
    expect(freeSpot(byId("clock")!, floor, [fx({})], 5, 5)).toEqual({ x: 5, y: 5 }); // hangs on the wall
  });
});
