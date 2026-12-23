import { api } from "./client";

/** one line of the audit timeline (audit_log or a revision). */
export interface AuditChange { field: string; before: unknown; after: unknown }
export interface AuditItem {
  source: "audit" | "revision"; id: number; at: string; user_id: string | null; user_name: string | null;
  module: string; action: string; target_id: string | null; target: string; changes: AuditChange[]; extra: Record<string, unknown>;
}
export interface AuditQuery { from?: string; to?: string; user?: string; module?: string; action?: string; q?: string; page?: number; page_size?: number }
export interface AuditOptions { modules: string[]; actions: string[]; users: { id: string; name: string }[] }

export function auditQuery(q: AuditQuery): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? "?" + s : "";
}

export const auditApi = {
  list: (q: AuditQuery) => api.get<{ items: AuditItem[]; total: number; page: number; page_size: number }>("/audit" + auditQuery(q)),
  options: () => api.get<AuditOptions>("/audit/options"),
  exportUrl: (q: AuditQuery) => "/api/v1/audit/export" + auditQuery(q),
};
