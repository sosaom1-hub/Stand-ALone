/**
 * IT devices in the arrange panel (P6.15): how types are grouped and searched, where a device may stand,
 * how to put a placement back (undo), and what a copy keeps.
 */
import type { AssetRow } from "../api/assets";
import type { Asset, AssetType, Fixture, Placement } from "../api/types";
import { overlapsWall } from "./decor-place";

/** the drag payload of a "waiting" card: the asset id (new devices use the type chip's `application/x-itops-type`) */
export const ASSET_MIME = "application/x-itops-asset";
export const TYPE_MIME = "application/x-itops-type";

export type DeviceGroup = "network" | "endpoints" | "wireless" | "other";
export const DEVICE_GROUPS: { id: DeviceGroup; th: string }[] = [
  { id: "network", th: "ตู้และเครือข่าย" },
  { id: "endpoints", th: "คอมพิวเตอร์และจอ" },
  { id: "wireless", th: "ไร้สายและความปลอดภัย" },
  { id: "other", th: "อื่น ๆ" },
];
const GROUP: Record<string, DeviceGroup> = {
  rack: "network", mini_rack: "network", server: "network", switch: "network", router: "network", router_4g: "network",
  firewall: "network", storage: "network", ups: "network", fiber: "network", nvr: "network", pabx: "network",
  pc: "endpoints", laptop: "endpoints", monitor: "endpoints", printer: "endpoints", tv_display: "endpoints", ip_phone: "endpoints",
  access_point: "wireless", cctv: "wireless", face_scanner: "wireless", door_access: "wireless",
};
export const groupOf = (code: string): DeviceGroup => GROUP[code] ?? "other";

/** mounted on the ceiling: walls below don't get in the way */
export const CEILING_TYPES = new Set(["access_point", "cctv"]);

const norm = (s: string) => s.normalize("NFC").toLowerCase();

export function searchTypes(types: readonly AssetType[], q: string, group?: DeviceGroup): AssetType[] {
  const words = norm(q).split(/\s+/u).filter(Boolean);
  return types
    .filter((t) => t.is_active && (!group || groupOf(t.code) === group))
    .filter((t) => { const hay = norm(`${t.name_th} ${t.name_en} ${t.code}`); return words.every((w) => hay.includes(w)); })
    .sort((a, b) => a.sort - b.sort);
}

/** True when a device of this type at (x, y) would stand in a wall, partition or column. */
export function wallBlocks(t: AssetType, x: number, y: number, fixtures: readonly Fixture[]): boolean {
  if (CEILING_TYPES.has(t.code)) return false;
  return overlapsWall({ x_m: x, y_m: y, w_m: t.default_w_m, d_m: t.default_d_m, rotation_deg: 0 }, fixtures);
}

/** The PUT /placement body (without version) that puts an asset back where `p` says it was. */
export function restoreBody(p: Placement): Record<string, unknown> {
  if (p.mode === "floor") {
    return { mode: "floor", floor_id: p.floor_id, x_m: p.x_m, y_m: p.y_m, z_m: p.z_m ?? 0, rotation_deg: p.rotation_deg ?? 0, mount: p.mount };
  }
  if (p.mode === "rack_u") return { mode: "rack_u", container_id: p.container_id, u_start: p.u_start, u_height: p.u_height };
  if (p.mode === "container") {
    return { mode: "container", container_id: p.container_id, local_x_m: p.local_x_m ?? 0, local_y_m: p.local_y_m ?? 0, local_z_m: p.local_z_m ?? 0 };
  }
  return { mode: "unplaced" };
}

/** Ctrl+D: a new device of the same kind. Asset code, serial, IP, MAC and hostname must stay unique, so they are left out. */
export function copyBody(a: Asset): Record<string, unknown> {
  const body: Record<string, unknown> = { name: `${a.name} (สำเนา)`, type_code: a.type_code, vendor: a.vendor, model: a.model,
    lifecycle: a.lifecycle, is_asset: a.is_asset };
  if (a.look) body["look"] = a.look; // a copy of a copier is a copier
  return body;
}

/** Waiting devices: the ones imported for this floor first, then by name. */
export function waitingFirst<T extends Pick<AssetRow, "name" | "start_floor">>(rows: readonly T[], level: number): T[] {
  return [...rows].sort((a, b) => Number(b.start_floor === level) - Number(a.start_floor === level) || a.name.localeCompare(b.name, "th"));
}
