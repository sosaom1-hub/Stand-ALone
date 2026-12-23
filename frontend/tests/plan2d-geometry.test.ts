import { describe, expect, it } from "vitest";
import type { Fixture, Floor } from "../src/api/types";
import {
  clampPolygonDelta, clientToPlan, fitViewBox, fixtureCorners, insertVertex, moveVertex, nearestEdge, orthogonal,
  rectFixture, removeVertex, segmentFixture, segmentOf, translatePolygon, zoomViewBox,
} from "../src/plan2d/geometry";

const floor: Floor = { id: "f", building_id: "b", level: 1, name: "ชั้น 1", width_m: 24.3, depth_m: 12.2, height_m: 2.7, version: 1 };
const fx = (p: Partial<Fixture>): Fixture => ({
  id: "x", floor_id: "f", room_id: null, kind: "wall", x_m: 0, y_m: 0, z_m: 0, w_m: 1, d_m: 0.1, h_m: 2.7,
  rotation_deg: 0, props: {}, version: 1, ...p,
});
const round = (pts: [number, number][]) => pts.map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);

describe("fixtures from drawing gestures", () => {
  it("turns a horizontal segment into a wall centred between the clicks", () => {
    expect(segmentFixture([1, 2], [5, 2], 0.1)).toEqual({ x_m: 3, y_m: 2, w_m: 4, d_m: 0.1, rotation_deg: 0 });
  });

  it("vertical segment pointing down the plan is rotated 90° (clockwise, y down)", () => {
    expect(segmentFixture([2, 1], [2, 4], 0.08)).toEqual({ x_m: 2, y_m: 2.5, w_m: 3, d_m: 0.08, rotation_deg: 90 });
    expect(segmentFixture([2, 4], [2, 1], 0.08).rotation_deg).toBe(270);
  });

  it("round-trips a wall back to its two end points", () => {
    const seg = segmentOf(fx({ x_m: 2, y_m: 2.5, w_m: 3, rotation_deg: 90 }));
    expect(round(seg)).toEqual([[2, 1], [2, 4]]);
  });

  it("drags a rectangle in any direction", () => {
    expect(rectFixture([5, 4], [2, 1])).toEqual({ x_m: 3.5, y_m: 2.5, w_m: 3, d_m: 3, rotation_deg: 0 });
  });

  it("corners of a rotated fixture", () => {
    const c = fixtureCorners(fx({ x_m: 1, y_m: 1, w_m: 2, d_m: 1, rotation_deg: 90 }));
    expect(round(c)).toEqual([[1.5, 0], [1.5, 2], [0.5, 2], [0.5, 0]]);
  });

  it("orthogonal() snaps the second point onto the closer axis", () => {
    expect(orthogonal([0, 0], [5, 0.4])).toEqual([5, 0]);
    expect(orthogonal([1, 1], [1.3, 6])).toEqual([1, 6]);
  });
});

describe("room polygons", () => {
  const sq: [number, number][] = [[1, 1], [3, 1], [3, 3], [1, 3]];

  it("moves, keeping the shape inside the floor", () => {
    expect(translatePolygon(sq, 1, 2)).toEqual([[2, 3], [4, 3], [4, 5], [2, 5]]);
    expect(clampPolygonDelta(sq, floor, -5, 0.5)).toEqual([-1, 0.5]);
    expect(clampPolygonDelta(sq, floor, 30, 30)).toEqual([21.3, 9.2]);
  });

  it("moves a single corner, clamped to the floor", () => {
    expect(moveVertex(sq, 2, [30, -2], floor)).toEqual([[1, 1], [3, 1], [24.3, 0], [1, 3]]);
  });

  it("adds a corner on the nearest edge and removes one but never below 3", () => {
    expect(nearestEdge(sq, [2, 1.1])).toBe(0);
    expect(nearestEdge(sq, [3.05, 2])).toBe(1);
    expect(insertVertex(sq, 0, [2, 1])).toEqual([[1, 1], [2, 1], [3, 1], [3, 3], [1, 3]]);
    expect(removeVertex(sq, 1)).toEqual([[1, 1], [3, 3], [1, 3]]);
    expect(removeVertex([[0, 0], [1, 0], [1, 1]], 0)).toBeNull();
  });
});

describe("view box", () => {
  it("fits the floor with a margin", () => {
    expect(fitViewBox(floor, 1)).toEqual({ x: -1, y: -1, w: 26.3, h: 14.2 });
  });

  it("zooms around a point, keeping that point fixed", () => {
    const vb = { x: 0, y: 0, w: 20, h: 10 };
    const z = zoomViewBox(vb, 0.5, [10, 5]);
    expect(z).toEqual({ x: 5, y: 2.5, w: 10, h: 5 });
    const corner = zoomViewBox(vb, 2, [0, 0]);
    expect(corner).toEqual({ x: 0, y: 0, w: 40, h: 20 });
  });

  it("limits zoom", () => {
    const vb = { x: 0, y: 0, w: 2, h: 1 };
    expect(zoomViewBox(vb, 0.1, [1, 0.5]).w).toBeGreaterThanOrEqual(1);
    expect(zoomViewBox({ x: 0, y: 0, w: 900, h: 450 }, 10, [0, 0]).w).toBeLessThanOrEqual(1000);
  });
});

describe("screen → plan", () => {
  it("maps pixels through a letterboxed viewBox", () => {
    const vb = { x: -1, y: -1, w: 20, h: 10 };
    // 1000×1000 px box: scale 50 px/m, content 1000×500 centred vertically (250 px bands)
    const rect = { left: 100, top: 0, width: 1000, height: 1000 };
    expect(clientToPlan(vb, rect, 100, 250)).toEqual([-1, -1]);
    expect(clientToPlan(vb, rect, 600, 500)).toEqual([9, 4]);
    expect(clientToPlan(vb, rect, 1100, 750)).toEqual([19, 9]);
  });
});
