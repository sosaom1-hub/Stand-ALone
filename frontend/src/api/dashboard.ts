/** Home page summary. */
import { api } from "./client";

type Counts = { total: number; ok: number; warn: number; down: number; nodata: number; maintenance: number; unmonitored: number };
export interface Summary {
  generated_at: string; data_updated_at: string | null; monitor_heartbeat_at: string | null;
  totals: { assets: number; ok: number; warn: number; down: number; nodata: number; maintenance: number; unmonitored: number;
    open_alerts: number; warranty_90d: number; not_asset: number };
  by_type: (Counts & { type: string; name: string })[];
  by_floor: (Counts & { floor_id: string; level: number; name: string; waiting: number })[];
  by_is_asset: { true: number; false: number };
  by_lifecycle: Record<string, number>;
  open_alerts: { id: string; asset_id: string; asset_name: string; severity: string; title: string; state: string; opened_at: string }[];
  recent_changes: { at: string; kind: string; asset_id: string; asset_name: string; user_name: string | null }[];
}

export const dashboardApi = { summary: () => api.get<Summary>("/dashboard/summary") };
