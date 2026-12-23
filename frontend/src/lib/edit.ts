import type { Floor, RackSlot } from "../api/types";

const STEP = 0.05;

export function snap(v: number, step = STEP): number {
  return Math.round(Math.round(v / step) * step * 1000) / 1000;
}

/** world (origin at floor centre, z = plan y) → plan metres */
export function fromWorld(f: Floor, wx: number, wz: number): { x: number; y: number } {
  return { x: Math.round((wx + f.width_m / 2) * 1e6) / 1e6, y: Math.round((wz + f.depth_m / 2) * 1e6) / 1e6 };
}

export function clampToFloor(f: Floor, x: number, y: number): { x: number; y: number } {
  return { x: Math.min(f.width_m, Math.max(0, x)), y: Math.min(f.depth_m, Math.max(0, y)) };
}

/** Lowest-U start of the highest free run that can hold `height` U, or null if nothing fits. */
export function firstFreeSlot(free: [number, number][], height: number): number | null {
  const fits = free.filter(([lo, hi]) => hi - lo + 1 >= height).sort((a, b) => b[1] - a[1]);
  const best = fits[0];
  return best ? best[1] - height + 1 : null;
}

/** The device directly above/below `id` in rack order (ignoring gaps). */
export function neighbour(slots: RackSlot[], id: string, dir: "up" | "down"): RackSlot | null {
  const sorted = [...slots].sort((a, b) => b.u_start - a.u_start);
  const i = sorted.findIndex((s) => s.asset_id === id);
  if (i < 0) return null;
  return sorted[dir === "up" ? i - 1 : i + 1] ?? null;
}
