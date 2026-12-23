import { describe, expect, it } from "vitest";
import type { Fixture } from "../src/api/types";
import { mountOnDrop, mountText, surfaceAt } from "../src/lib/surface";

const fx = (o: Partial<Fixture> & { id: string }): Fixture => ({
  floor_id: "f", room_id: null, kind: "desk", x_m: 10, y_m: 3, z_m: 0, w_m: 4, d_m: 1, h_m: 0.75,
  rotation_deg: 0, props: {}, version: 1, ...o,
});

describe("surfaceAt", () => {
  const counter = fx({ id: "counter" });

  it("finds the desk under a point and its top height", () => {
    expect(surfaceAt([counter], 11.9, 3.4)).toEqual({ fixtureId: "counter", z: 0.75 });
    expect(surfaceAt([counter], 8.0, 2.5)).toEqual({ fixtureId: "counter", z: 0.75 }); // corner, inclusive
  });

  it("returns null off the desk", () => {
    expect(surfaceAt([counter], 12.1, 3)).toBeNull();
    expect(surfaceAt([counter], 10, 3.6)).toBeNull();
  });

  it("handles rotated desks (plan rotation is clockwise seen from above)", () => {
    const r90 = fx({ id: "r90", rotation_deg: 90 }); // now 1 m wide (x) and 4 m deep (y)
    expect(surfaceAt([r90], 10, 4.8)?.fixtureId).toBe("r90");
    expect(surfaceAt([r90], 11.5, 3)).toBeNull();
    const r30 = fx({ id: "r30", w_m: 4, d_m: 0.4, rotation_deg: 30 });
    // 1.5 m along the desk's long axis after turning 30° clockwise (y grows downward on the plan)
    const p = { x: 10 + 1.5 * Math.cos(Math.PI / 6), y: 3 + 1.5 * Math.sin(Math.PI / 6) };
    expect(surfaceAt([r30], p.x, p.y)?.fixtureId).toBe("r30");
    expect(surfaceAt([r30], p.x, 3 - 1.5 * Math.sin(Math.PI / 6))).toBeNull(); // the mirror point is off it
  });

  it("uses cabinet tops too, and picks the highest surface where they overlap", () => {
    const cab = fx({ id: "cab", kind: "cabinet", x_m: 9, y_m: 3, w_m: 1, d_m: 0.6, h_m: 1.1 });
    expect(surfaceAt([counter, cab], 9, 3)).toEqual({ fixtureId: "cab", z: 1.1 });
    expect(surfaceAt([cab, counter], 11, 3)).toEqual({ fixtureId: "counter", z: 0.75 });
  });

  it("ignores walls, doors, columns and other non-surfaces", () => {
    for (const kind of ["wall", "door", "column", "partition", "label", "opening"]) {
      expect(surfaceAt([fx({ id: kind, kind })], 10, 3)).toBeNull();
    }
  });

  it("counts a raised desk's own height (z_m + h_m)", () => {
    expect(surfaceAt([fx({ id: "shelf", z_m: 0.9, h_m: 0.05 })], 10, 3)?.z).toBeCloseTo(0.95);
  });
});

describe("mountOnDrop", () => {
  const desk = { fixtureId: "counter", z: 0.75 };

  it("puts floor items onto a desk and back down", () => {
    expect(mountOnDrop("floor", desk)).toEqual({ mount: "desk", z_m: 0.75 });
    expect(mountOnDrop(null, desk)).toEqual({ mount: "desk", z_m: 0.75 });
    expect(mountOnDrop("desk", null)).toEqual({ mount: "floor", z_m: 0 });
  });

  it("leaves ceiling and wall mounts alone", () => {
    expect(mountOnDrop("ceiling", desk)).toBeNull();
    expect(mountOnDrop("wall", null)).toBeNull();
  });
});

describe("mountText", () => {
  const counter = fx({ id: "counter", props: { label: "เคาน์เตอร์" } });
  const cab = fx({ id: "cab", kind: "cabinet", x_m: 2, y_m: 2, w_m: 1, d_m: 0.5, h_m: 1, props: {} });

  it("names the desk an item stands on", () => {
    expect(mountText("desk", [counter], 11, 3)).toBe("บนโต๊ะ (เคาน์เตอร์)");
    expect(mountText("desk", [cab], 2, 2)).toBe("บนตู้");
    expect(mountText("desk", [counter], 1, 1)).toBe("บนโต๊ะ");
  });

  it("uses the plain mount names otherwise", () => {
    expect(mountText("ceiling", [counter], 11, 3)).toBe("ติดเพดาน");
    expect(mountText("floor", [], 0, 0)).toBe("วางพื้น");
    expect(mountText("odd", [], 0, 0)).toBe("odd");
  });
});
