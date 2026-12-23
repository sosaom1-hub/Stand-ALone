/**
 * Surfaces devices can stand on: the tops of desks and cabinets.
 * Shared by the 3D view, the 2D editor and palette drops so they all agree.
 */
import type { Fixture } from "../api/types";
import { MOUNT } from "./format";

export const SURFACE_KINDS = new Set(["desk", "cabinet"]);
const EPS = 1e-6;

export interface Surface { fixtureId: string; z: number }

/** The highest desk/cabinet top under plan point (x, y), or null. Handles rotated fixtures. */
export function surfaceAt(fixtures: readonly Fixture[], x: number, y: number): Surface | null {
  let best: Surface | null = null;
  for (const f of fixtures) {
    if (!SURFACE_KINDS.has(f.kind)) continue;
    // into the fixture's own frame: undo its clockwise (on a y-down plan) rotation
    const a = (f.rotation_deg * Math.PI) / 180;
    const dx = x - f.x_m, dy = y - f.y_m;
    const lx = dx * Math.cos(a) + dy * Math.sin(a);
    const ly = -dx * Math.sin(a) + dy * Math.cos(a);
    if (Math.abs(lx) > f.w_m / 2 + EPS || Math.abs(ly) > f.d_m / 2 + EPS) continue;
    const z = Math.round((f.z_m + f.h_m) * 1000) / 1000;
    if (!best || z > best.z) best = { fixtureId: f.id, z };
  }
  return best;
}

/**
 * Mount and height after dropping an item at a spot: onto the surface there, or back on the floor.
 * Ceiling and wall mounts are never changed automatically (returns null = keep as is).
 */
export function mountOnDrop(current: string | null, surface: Surface | null): { mount: string; z_m: number } | null {
  if (current === "ceiling" || current === "wall") return null;
  return surface ? { mount: "desk", z_m: surface.z } : { mount: "floor", z_m: 0 };
}

/** How the drawer describes a mount, naming the desk/cabinet for items on one: "บนโต๊ะ (เคาน์เตอร์)". */
export function mountText(mount: string, fixtures: readonly Fixture[], x: number, y: number): string {
  if (mount !== "desk") return MOUNT[mount] ?? mount;
  const s = surfaceAt(fixtures, x, y);
  const f = s ? fixtures.find((q) => q.id === s.fixtureId) : undefined;
  if (!f) return MOUNT["desk"] ?? "บนโต๊ะ";
  const base = f.kind === "cabinet" ? "บนตู้" : "บนโต๊ะ";
  const label = typeof f.props["label"] === "string" ? f.props["label"].trim() : "";
  return label ? `${base} (${label})` : base;
}
