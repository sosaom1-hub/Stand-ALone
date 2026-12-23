/** Search across every floor (Task 16): name, asset code, serial number, IP or hostname → where it is. */
import { api } from "./client";

export type SearchField = "asset_code" | "serial_no" | "ip_address" | "hostname" | "name" | "service_tag" | "model" | "mac_address";
export interface SearchHit {
  id: string; name: string; type_code: string; asset_code: string | null; serial_no: string | null;
  ip_address: string | null; hostname: string | null;
  /** which field matched */
  matched: SearchField | string;
  /** what was found in that field (an IP, a MAC, a service tag…) */
  matched_value: string;
  placed: boolean; floor_id: string | null; floor_level: number | null; floor_name: string | null; room_name: string | null;
  /** not placed yet: waits on this floor level (imported) */
  start_floor: number | null;
  /** the site, when it is not head office */
  site_name?: string | null;
}

export const searchApi = {
  find: (q: string, limit = 12) => api.get<SearchHit[]>(`/search?${new URLSearchParams({ q, limit: String(limit) })}`),
  /** the device a QR label points at: its asset code, or its id (Task 17) */
  lookup: (key: string) => api.get<SearchHit>(`/assets/lookup/${encodeURIComponent(key)}`),
};
