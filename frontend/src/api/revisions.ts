/** History of every write, and item-by-item revert. */
import { api } from "./client";

export type Entity = "asset" | "placement" | "room" | "fixture" | "floor" | "monitor_check" | "network_link";
export type Action = "create" | "update" | "delete" | "restore" | "revert";
export interface Revision {
  id: number; at: string; user_id: string | null; user_name: string | null; request_id: string | null;
  entity: Entity; entity_id: string; action: Action;
  before: Record<string, unknown> | null; after: Record<string, unknown> | null;
  reverts_id: number | null; reverted_by: number | null; changed: string[]; label: string; revertible: boolean;
}
export interface RevisionQuery { entity?: Entity | ""; entity_id?: string; user?: string; from?: string; to?: string; page?: number; page_size?: number }
export interface RevisionPage { items: Revision[]; total: number; page: number; page_size: number }

export function revisionsPath(q: RevisionQuery): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return "/revisions" + (s ? "?" + s : "");
}

export const revisionsApi = {
  list: (q: RevisionQuery) => api.get<RevisionPage>(revisionsPath(q)),
  people: () => api.get<{ id: string; display_name: string }[]>("/revisions/people"),
  revert: (id: number) => api.post<{ revision_id: number }>(`/revisions/${id}/revert`),
};
