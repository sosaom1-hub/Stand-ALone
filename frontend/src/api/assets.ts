/** The all-assets table. */
import { api } from "./client";
import type { Asset } from "./types";

export type MonitorStatus = "ok" | "warn" | "down" | "nodata" | "maintenance";
export interface AssetRow extends Asset {
  department_id: string | null; department_name: string | null;
  floor_id: string | null; floor_name: string | null; room_id: string | null; room_name: string | null;
  /** imported / added without a place yet: waits on this floor level */
  start_floor: number | null;
  status: MonitorStatus | null; comment_count: number;
}
export interface AssetPage { items: AssetRow[]; total: number; page: number; page_size: number }
/** a unit of the organisation: a line (สาย) over divisions (ฝ่าย) over departments (แผนก), linked by parent_id */
export interface Department {
  id: string; code: string; name: string; kind: "line" | "division" | "department"; parent_id: string | null; sort: number; version: number;
}
export type BulkSet = Partial<{ is_asset: boolean; lifecycle: string; department_id: string | null }>;

export const assetsApi = {
  list: (query: string) => api.get<AssetPage>("/assets?" + query),
  departments: () => api.get<Department[]>("/departments"),
  createDepartment: (body: { code: string; name: string; kind?: Department["kind"]; parent_id?: string | null }) =>
    api.post<Department>("/departments", body),
  updateDepartment: (id: string, body: { version: number; code?: string; name?: string }) =>
    api.patch<Department>(`/departments/${encodeURIComponent(id)}`, body),
  deleteDepartment: (id: string) => api.del(`/departments/${encodeURIComponent(id)}`),
  bulk: (items: { id: string; version: number }[], set: BulkSet) =>
    api.patch<{ items: Asset[] }>("/assets/bulk", { items, set }),
};
