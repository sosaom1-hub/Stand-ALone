/**
 * Putting decor on the plan: what a catalog item saves as, whether it sits on a wall, and
 * where a copy goes. Plan metres, y down, rotation clockwise in degrees (same as plan2d/geometry.ts).
 */
import type { Fixture, Floor } from "../api/types";
import type { FixtureBody } from "../plan2d/commands";
import { type Box, fixtureCorners } from "../plan2d/geometry";
import type { DecorEntry } from "../scene/decor/catalog";
import { clampToFloor, snap } from "./edit";

/** the drag payload of a catalog card: its id */
export const DECOR_MIME = "application/x-itops-decor";

/** what a decor item must not stand in */
export const WALL_KINDS = new Set(["wall", "glass_wall", "partition", "column"]);
/** how far a copy lands from its original (metres, both axes) */
const COPY_OFFSET = 0.5;
/** shapes that only touch are not overlapping */
const TOUCH = 0.005;

export function decorBody(e: DecorEntry, floor: Floor, x: number, y: number, rotation_deg = 0): FixtureBody {
  const p = clampToFloor(floor, snap(x), snap(y));
  const [w, h, d] = e.size;
  return { floor_id: floor.id, kind: e.kind, x_m: p.x, y_m: p.y, z_m: e.z ?? 0, w_m: w, d_m: d, h_m: h, rotation_deg,
    props: { model: e.id } };
}

type Rect = Pick<Box, "x_m" | "y_m" | "w_m" | "d_m" | "rotation_deg">;

function axes(r: Rect): [number, number][] {
  const t = (r.rotation_deg * Math.PI) / 180;
  return [[Math.cos(t), Math.sin(t)], [-Math.sin(t), Math.cos(t)]];
}

/** separating-axis test for two rotated rectangles, with a little slack so touching faces don't count */
function overlaps(a: Rect, b: Rect): boolean {
  const ca = fixtureCorners(a), cb = fixtureCorners(b);
  for (const [ax, ay] of [...axes(a), ...axes(b)]) {
    const pa = ca.map(([x, y]) => x * ax + y * ay), pb = cb.map(([x, y]) => x * ax + y * ay);
    if (Math.max(...pa) - TOUCH <= Math.min(...pb) || Math.max(...pb) - TOUCH <= Math.min(...pa)) return false;
  }
  return true;
}

/** True when the footprint stands in a wall, glass wall, partition or column (the ghost turns red). */
export function overlapsWall(box: Rect, fixtures: readonly Fixture[]): boolean {
  return fixtures.some((f) => WALL_KINDS.has(f.kind) && overlaps(box, f));
}

/** Ctrl+D: the same thing half a metre down and to the right (or back, near the far edges). */
export function duplicateBody(f: Fixture, floor: Floor): FixtureBody {
  const step = (v: number, max: number) => snap(v + COPY_OFFSET <= max ? v + COPY_OFFSET : Math.max(0, v - COPY_OFFSET));
  return { floor_id: f.floor_id, room_id: f.room_id, kind: f.kind, x_m: step(f.x_m, floor.width_m), y_m: step(f.y_m, floor.depth_m),
    z_m: f.z_m, w_m: f.w_m, d_m: f.d_m, h_m: f.h_m, rotation_deg: f.rotation_deg, props: { ...f.props } };
}

/** The nearest point to (x, y) where `clear` holds, searching outwards in 0.5 m rings; null when there is none. */
export function nearestClear(floor: Floor, x: number, y: number, clear: (x: number, y: number) => boolean): { x: number; y: number } | null {
  for (let ring = 0; ring <= 20; ring++) {
    const r = ring * COPY_OFFSET;
    const steps = ring === 0 ? 1 : ring * 8;
    for (let i = 0; i < steps; i++) {
      const t = (i / steps) * Math.PI * 2;
      const p = clampToFloor(floor, snap(x + Math.cos(t) * r), snap(y + Math.sin(t) * r));
      if (clear(p.x, p.y)) return p;
    }
  }
  return null;
}

/** The nearest point to (x, y) where a catalog item stands clear of walls. */
export function freeSpot(e: DecorEntry, floor: Floor, fixtures: readonly Fixture[], x: number, y: number): { x: number; y: number } | null {
  const [w, , d] = e.size;
  return nearestClear(floor, x, y, (px, py) => Boolean(e.onWall) || !overlapsWall({ x_m: px, y_m: py, w_m: w, d_m: d, rotation_deg: 0 }, fixtures));
}
