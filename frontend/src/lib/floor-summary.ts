/** The open floor at a glance (sidebar tabs "ภาพรวม" and "ข้อมูล"): counts by status and type, its open alerts. */
import type { Alert, StatusName, StatusView } from "../api/monitor";
import type { FloorDetail } from "../api/types";

export type StatusKey = StatusName | "unmonitored";
/** worst first */
export const STATUS_ORDER: StatusKey[] = ["down", "warn", "ok", "nodata", "maintenance", "unmonitored"];

export interface FloorSummary {
  devices: number; racks: number; rooms: number; decor: number;
  /** asset ids per status */
  byStatus: Record<StatusKey, string[]>;
  byType: { code: string; count: number }[];
  /** open alerts of devices on this floor */
  alerts: Alert[];
}

export function summarize(d: FloorDetail, statuses: readonly StatusView[], openAlerts: readonly Alert[]): FloorSummary {
  const here = new Set(d.assets.map((a) => a.asset.id));
  const of = new Map(statuses.map((s) => [s.asset_id, s.status]));
  const byStatus = Object.fromEntries(STATUS_ORDER.map((k) => [k, [] as string[]])) as Record<StatusKey, string[]>;
  const types = new Map<string, number>();
  for (const { asset } of d.assets) {
    byStatus[of.get(asset.id) ?? "unmonitored"].push(asset.id);
    types.set(asset.type_code, (types.get(asset.type_code) ?? 0) + 1);
  }
  return {
    devices: d.assets.length,
    racks: Object.keys(d.racks ?? {}).length,
    rooms: d.rooms.length,
    decor: d.fixtures.filter((f) => f.kind === "decor" || typeof f.props["model"] === "string").length,
    byStatus,
    byType: [...types].map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count || a.code.localeCompare(b.code)),
    alerts: openAlerts.filter((a) => a.state === "open" && here.has(a.asset_id)),
  };
}

/** "15 นาทีที่แล้ว" */
export function ageText(iso: string | null, now = new Date()): string {
  if (!iso) return "—";
  const s = Math.max(0, (now.getTime() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "เมื่อสักครู่";
  if (s < 3600) return `${Math.floor(s / 60)} นาทีที่แล้ว`;
  if (s < 86400) return `${Math.floor(s / 3600)} ชั่วโมงที่แล้ว`;
  return `${Math.floor(s / 86400)} วันที่แล้ว`;
}
