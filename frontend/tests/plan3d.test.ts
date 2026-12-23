import { describe, expect, it } from "vitest";
import {
  U_HEIGHT, assetTransforms, centroid, rackDepth, rackHeight, roomLabelAt, rotationY, toWorld,
} from "../src/lib/plan3d";
import type { AssetType, Floor, PlacedAsset, Placement } from "../src/api/types";

const floor: Floor = { id: "f", building_id: "b", level: 1, name: "ชั้น 1", width_m: 24.3, depth_m: 12.2, height_m: 2.7, version: 1 };

const type = (code: string, w: number, d: number, h: number, extra: Partial<AssetType> = {}): AssetType => ({
  code, name_th: code, name_en: code, icon: "x", color: "#000", default_w_m: w, default_d_m: d, default_h_m: h,
  rack_mountable: false, default_u_height: null, is_container: false, monitorable: false, default_check: null,
  is_active: true, sort: 0, ...extra,
});
const TYPES = new Map([
  ["rack", type("rack", .6, .6, .6, { is_container: true })],
  ["switch", type("switch", .44, .25, .044, { rack_mountable: true, default_u_height: 1 })],
  ["access_point", type("access_point", .2, .2, .05)],
  ["mini_rack", type("mini_rack", .5, .5, .62, { is_container: true })],
  ["server", type("server", .44, .7, .09)],
]);

const pl = (asset_id: string, p: Partial<Placement>): Placement => ({
  asset_id, mode: "floor", floor_id: "f", room_id: null, room_name: null, x_m: null, y_m: null, z_m: null,
  rotation_deg: null, mount: null, container_id: null, u_start: null, u_height: null,
  local_x_m: null, local_y_m: null, local_z_m: null, version: 1, ...p,
});
const placed = (id: string, type_code: string, p: Partial<Placement>): PlacedAsset => ({
  asset: { id, name: id, type_code, asset_code: null, vendor: null, model: null, lifecycle: "in_use", ip_address: null },
  placement: pl(id, p),
});

describe("plan → world coordinates", () => {
  it("puts the floor centre at the world origin; plan y becomes world z", () => {
    expect(toWorld(floor, 0, 0)).toEqual({ x: -12.15, z: -6.1 });
    expect(toWorld(floor, 24.3, 12.2)).toEqual({ x: 12.15, z: 6.1 });
  });

  it("turns plan degrees (clockwise when y points down) into a three.js Y rotation", () => {
    expect(rotationY(0)).toBe(0);
    expect(rotationY(90)).toBeCloseTo(-Math.PI / 2);
  });

  it("computes a polygon centroid for room labels", () => {
    expect(centroid([[0, 0], [4, 0], [4, 2], [0, 2]])).toEqual({ x: 2, y: 1 });
  });

  it("sizes racks from their U capacity", () => {
    expect(rackHeight(9, .6)).toBeCloseTo(.13 + 9 * U_HEIGHT);
    expect(rackHeight(null, .62)).toBe(.62);
  });

  it("makes a full-height rack deep (the server room's 42U is 0.6 × 0.9 m, SPEC §18.4)", () => {
    expect(rackDepth(42, .6)).toBe(.9);
    expect(rackDepth(24, .6)).toBe(.9);
    expect(rackDepth(15, .6)).toBe(.6); // a wall-height network rack keeps its type depth
    expect(rackDepth(null, .5)).toBe(.5);
  });
});

describe("asset transforms", () => {
  const assets = [
    placed("rack", "rack", { x_m: 2.4, y_m: 6.7, rotation_deg: 180, mount: "floor", z_m: 0 }),
    placed("sw", "switch", { mode: "rack_u", floor_id: null, container_id: "rack", u_start: 9, u_height: 1 }),
    placed("ap", "access_point", { x_m: 12.08, y_m: 8.39, z_m: 2.62, mount: "ceiling" }),
    placed("mini", "mini_rack", { x_m: 1, y_m: 1 }),
    placed("srv", "server", { mode: "container", floor_id: null, container_id: "mini", local_x_m: .05 }),
    placed("lost", "server", { mode: "rack_u", floor_id: null, container_id: "missing", u_start: 1, u_height: 1 }),
  ];
  const racks = new Map([["rack", 9], ["mini", null]]);
  const t = assetTransforms(floor, assets, TYPES, racks);

  it("places floor items at their centre with the bottom at z_m", () => {
    const ap = t.get("ap")!;
    expect(ap.parent).toBeNull();
    expect(ap.position.x).toBeCloseTo(12.08 - 12.15);
    expect(ap.position.z).toBeCloseTo(8.39 - 6.1);
    expect(ap.position.y).toBeCloseTo(2.62 + .05 / 2);
    expect(ap.size).toEqual([.2, .05, .2]);
  });

  it("gives racks their U height and rotation", () => {
    const r = t.get("rack")!;
    expect(r.size[1]).toBeCloseTo(rackHeight(9, .6));
    expect(r.rotationY).toBeCloseTo(-Math.PI);
    expect(r.position.y).toBeCloseTo(r.size[1] / 2);
  });

  it("gives a 42U rack its depth, and its U slots follow", () => {
    const tall = assetTransforms(floor, assets, TYPES, new Map([["rack", 42], ["mini", null]]));
    expect(tall.get("rack")!.size[2]).toBe(.9);
    expect(tall.get("sw")!.size[2]).toBeCloseTo(.9 * .8);
  });

  it("puts rack-mounted gear inside the rack, at its U, relative to the rack", () => {
    const sw = t.get("sw")!;
    expect(sw.parent).toBe("rack");
    expect(sw.size[1]).toBeCloseTo(1 * U_HEIGHT - .005);
    const rack = t.get("rack")!;
    expect(sw.position.y).toBeCloseTo(-rack.size[1] / 2 + .08 + 8 * U_HEIGHT + U_HEIGHT / 2);
    expect(sw.size[0]).toBeLessThan(.6);
  });

  it("places container contents relative to the container floor", () => {
    const srv = t.get("srv")!;
    const mini = t.get("mini")!;
    expect(srv.parent).toBe("mini");
    expect(srv.position.x).toBeCloseTo(.05);
    expect(srv.position.y).toBeCloseTo(-mini.size[1] / 2 + .09 / 2);
  });

  it("skips items whose container is not on this floor", () => {
    expect(t.has("lost")).toBe(false);
  });
});

describe("roomLabelAt (SPEC §27)", () => {
  const rect: [number, number][] = [[0, 0], [10, 0], [10, 6], [0, 6]];
  // an L: a wide top arm and a narrow left leg; the corners' average (≈3.3, 3.3) is in the empty corner
  const ell: [number, number][] = [[0, 0], [10, 0], [10, 2], [2, 2], [2, 10], [0, 10]];
  const inL = (x: number, y: number) => (y >= 0 && y <= 2 && x >= 0 && x <= 10) || (x >= 0 && x <= 2 && y >= 0 && y <= 10);

  it("a rectangle keeps the old spot: centre across, a little below the top edge", () => {
    expect(roomLabelAt({ polygon: rect, label_x_m: null, label_y_m: null }, 0.6)).toEqual({ x: 5, y: 0.6 });
    expect(roomLabelAt({ polygon: [[0, 0], [4, 0], [4, 1], [0, 1]], label_x_m: null, label_y_m: null }, 0.6)).toEqual({ x: 2, y: 0.5 });
  });

  it("an L-shaped room gets a spot inside the room", () => {
    const p = roomLabelAt({ polygon: ell, label_x_m: null, label_y_m: null }, 0.6);
    expect(inL(p.x, p.y)).toBe(true);
  });

  it("a room open at the top (U) moves the label off the gap onto the nearest arm", () => {
    const u: [number, number][] = [[0, 0], [3, 0], [3, 5], [7, 5], [7, 0], [10, 0], [10, 8], [0, 8]];
    const p = roomLabelAt({ polygon: u, label_x_m: null, label_y_m: null }, 0.6);
    expect(p.y).toBe(0.6);
    expect(p.x <= 3 || p.x >= 7).toBe(true); // not over the gap between the arms
  });

  it("a label placed by hand wins, even outside the room", () => {
    expect(roomLabelAt({ polygon: ell, label_x_m: 8, label_y_m: 9 }, 0.6)).toEqual({ x: 8, y: 9 });
  });
});
