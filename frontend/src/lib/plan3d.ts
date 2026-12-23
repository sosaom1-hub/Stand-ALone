/**
 * Plan (metres, origin top-left, y down) → three.js world (metres, origin at floor centre, y up).
 * Plan x → world x, plan y → world z. Pure functions so they can be unit-tested without WebGL.
 */
import type { AssetType, Floor, PlacedAsset } from "../api/types";
import { modelFor } from "./device-model";

export const U_HEIGHT = 0.0445; // 1U in metres
const RACK_BASE = 0.08;          // plinth below U1
const RACK_EXTRA = 0.13;         // plinth + top cover

export interface Vec3 { x: number; y: number; z: number }
export interface Transform {
  parent: string | null;          // asset id of the containing rack, or null for the floor
  position: Vec3;                 // centre; relative to parent's centre when parent is set
  rotationY: number;
  size: [w: number, h: number, d: number];
}

export function toWorld(f: Floor, x: number, y: number): { x: number; z: number } {
  return { x: round(x - f.width_m / 2), z: round(y - f.depth_m / 2) };
}

/** Plan rotation in degrees (clockwise seen from above) → three.js rotation about +Y. */
export function rotationY(deg: number | null | undefined): number {
  return deg ? -(deg * Math.PI) / 180 : 0;
}

export function centroid(poly: [number, number][]): { x: number; y: number } {
  const n = poly.length;
  return { x: round(poly.reduce((s, p) => s + p[0], 0) / n), y: round(poly.reduce((s, p) => s + p[1], 0) / n) };
}

/** the stretches of the horizontal line at `y` that lie inside the polygon, as [from, to] pairs */
function rowInside(poly: [number, number][], y: number): [number, number][] {
  const xs: number[] = [];
  poly.forEach(([x1, y1], i) => {
    const [x2, y2] = poly[(i + 1) % poly.length] ?? [x1, y1];
    if ((y1 <= y) !== (y2 <= y)) xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
  });
  xs.sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < xs.length; i += 2) out.push([xs[i] ?? 0, xs[i + 1] ?? 0]);
  return out;
}

/**
 * Where a room's name label sits, in plan metres. A spot placed by hand wins. Otherwise the old rule —
 * the corners' average across, `below` metres under the top edge (or the middle, if higher) — moved onto the
 * nearest stretch of the room on that line when the rule lands outside it (an L-shaped room).
 */
export function roomLabelAt(r: { polygon: [number, number][]; label_x_m: number | null; label_y_m: number | null },
  below: number): { x: number; y: number } {
  if (r.label_x_m !== null && r.label_y_m !== null) return { x: r.label_x_m, y: r.label_y_m };
  const c = centroid(r.polygon);
  const ys = r.polygon.map((p) => p[1]);
  const top = Math.min(...ys), bottom = Math.max(...ys);
  const y = Math.min(c.y, top + below);
  // try the usual line first, then lower lines until one crosses the room
  for (const row of [y, ...[0.25, 0.5, 0.75].map((k) => top + (bottom - top) * k)]) {
    const spans = rowInside(r.polygon, row);
    if (spans.some(([a, b]) => c.x >= a && c.x <= b)) return { x: c.x, y: round(row) };
    const best = spans.sort((p, q) => Math.min(Math.abs(c.x - p[0]), Math.abs(c.x - p[1]))
      - Math.min(Math.abs(c.x - q[0]), Math.abs(c.x - q[1])))[0];
    if (best) return { x: round((best[0] + best[1]) / 2), y: round(row) };
  }
  return { x: c.x, y };
}

export function rackHeight(uCapacity: number | null, fallback: number): number {
  return uCapacity ? RACK_EXTRA + uCapacity * U_HEIGHT : fallback;
}

/** A full-height rack (24U and up) is a deep server rack, 0.9 m like the server room's 42U;
 *  smaller wall/network racks keep their type's depth. */
export const DEEP_RACK_U = 24;
export const DEEP_RACK_D = 0.9;
export function rackDepth(uCapacity: number | null, fallback: number): number {
  return uCapacity && uCapacity >= DEEP_RACK_U ? DEEP_RACK_D : fallback;
}

function round(v: number): number {
  return Math.round(v * 1e6) / 1e6;
}

/**
 * Work out where every asset goes. `racks` maps container asset id → U capacity (null = no U).
 * Items in a container that isn't on this floor are left out.
 */
export function assetTransforms(
  floor: Floor,
  assets: PlacedAsset[],
  types: Map<string, AssetType>,
  racks: Map<string, number | null>,
): Map<string, Transform> {
  const out = new Map<string, Transform>();
  const sizeOf = (a: PlacedAsset["asset"], mode: PlacedAsset["placement"]["mode"]): [number, number, number] => {
    const own = modelFor(a, mode).size; // a client UPS or a copier has its own real-world size
    if (own) return [...own];
    const t = types.get(a.type_code);
    return t ? [t.default_w_m, t.default_h_m, t.default_d_m] : [0.3, 0.3, 0.3];
  };

  for (const { asset, placement: p } of assets) {
    if (p.mode !== "floor" || p.x_m === null || p.y_m === null) continue;
    const size = sizeOf(asset, p.mode);
    if (racks.has(asset.id)) {
      const u = racks.get(asset.id) ?? null;
      size[1] = rackHeight(u, size[1]);
      size[2] = rackDepth(u, size[2]);
    }
    const w = toWorld(floor, p.x_m, p.y_m);
    out.set(asset.id, {
      parent: null,
      position: { x: w.x, y: round((p.z_m ?? 0) + size[1] / 2), z: w.z },
      rotationY: rotationY(p.rotation_deg),
      size,
    });
  }

  for (const { asset, placement: p } of assets) {
    if ((p.mode !== "rack_u" && p.mode !== "container") || !p.container_id) continue;
    const parent = out.get(p.container_id);
    if (!parent) continue;
    const [pw, ph, pd] = parent.size;
    if (p.mode === "rack_u" && p.u_start && p.u_height) {
      const depth = pd * 0.8;
      const h = p.u_height * U_HEIGHT - 0.005;
      out.set(asset.id, {
        parent: p.container_id,
        position: {
          x: 0,
          y: round(-ph / 2 + RACK_BASE + (p.u_start - 1) * U_HEIGHT + (p.u_height * U_HEIGHT) / 2),
          z: round(pd / 2 - depth / 2 - 0.03),
        },
        rotationY: 0,
        size: [round(pw - 0.08), round(h), round(depth)],
      });
    } else {
      const size = sizeOf(asset, p.mode);
      out.set(asset.id, {
        parent: p.container_id,
        position: { x: p.local_x_m ?? 0, y: round(-ph / 2 + (p.local_z_m ?? 0) + size[1] / 2), z: p.local_y_m ?? 0 },
        rotationY: 0,
        size,
      });
    }
  }
  return out;
}
