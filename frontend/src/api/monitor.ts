/** Monitoring status and alerts. */
import { api } from "./client";

export type StatusName = "ok" | "warn" | "down" | "nodata" | "maintenance";
export interface StatusView { asset_id: string; status: StatusName; since: string | null; last_check_at: string | null; reason: string }
export interface MonitorHealth { alive: boolean; beat_at: string | null; started_at: string | null; checks: number; host: string | null }
export interface StatusList { assets: StatusView[]; monitor: MonitorHealth }

export type AlertState = "open" | "ack" | "resolved";
export interface Alert {
  id: string; asset_id: string; asset_name: string; severity: "down" | "warn" | "info"; title: string; detail: string;
  state: AlertState; opened_at: string; acked_at: string | null; acked_by_name: string | null;
  resolved_at: string | null; resolved_by_name: string | null; note: string | null;
}

const id = (v: string) => encodeURIComponent(v);

export const monitorApi = {
  statuses: (floorId: string) => api.get<StatusList>(`/status?floor_id=${id(floorId)}`),
  alerts: (state: AlertState) => api.get<Alert[]>(`/alerts?state=${state}&limit=200`),
  ack: (alertId: string, note?: string) => api.post<Alert>(`/alerts/${id(alertId)}/ack`, note ? { note } : {}),
  resolve: (alertId: string, note?: string) => api.post<Alert>(`/alerts/${id(alertId)}/resolve`, note ? { note } : {}),
};

export type CheckKind = "icmp" | "tcp" | "http" | "zabbix"; // zabbix: results come from zabbix-bridge, never edited here
export interface Check {
  id: string; asset_id: string; kind: CheckKind; target: string; port: number | null; path: string | null;
  interval_s: number; timeout_ms: number; fail_threshold: number; warn_latency_ms: number; enabled: boolean; version: number;
}
export type CheckInput = Partial<Omit<Check, "id" | "asset_id" | "version">>;
export interface CheckResultView { at: string; ok: boolean; latency_ms: number | null; detail: string }
export interface MetricPoint { hour: string; samples: number; ok_samples: number; avg_latency_ms: number | null }
export interface Metrics { hours: number; samples: number; ok_samples: number; uptime_pct: number | null; points: MetricPoint[] }
export interface MaintenanceWindow {
  id: string; asset_id: string | null; floor_id: string | null; starts_at: string; ends_at: string; reason: string;
  created_at: string; created_by_name: string | null; cancelled_at: string | null;
}

export const checksApi = {
  list: (assetId: string) => api.get<Check[]>(`/assets/${id(assetId)}/checks`),
  create: (assetId: string, body: CheckInput) => api.post<Check>(`/assets/${id(assetId)}/checks`, body),
  update: (checkId: string, body: CheckInput & { version: number }) => api.patch<Check>(`/checks/${id(checkId)}`, body),
  remove: (checkId: string, version: number) => api.del(`/checks/${id(checkId)}`, { version }),
  run: (checkId: string) => api.post<CheckResultView>(`/checks/${id(checkId)}/run`),
  metrics: (assetId: string, hours: number) => api.get<Metrics>(`/assets/${id(assetId)}/metrics?hours=${hours}`),
};

export const windowsApi = {
  active: () => api.get<MaintenanceWindow[]>("/maintenance-windows?active=true"),
  create: (body: { asset_id?: string; floor_id?: string; starts_at: string; ends_at: string; reason: string }) =>
    api.post<MaintenanceWindow>("/maintenance-windows", body),
  cancel: (windowId: string) => api.del(`/maintenance-windows/${id(windowId)}`),
};
