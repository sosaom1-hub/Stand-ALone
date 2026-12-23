/** Company sites. Head office is site #1 and owns every device that names no other site. */
import { api, type Page } from "./client";

export type SiteKind = "hq" | "construction" | "branch" | "warehouse" | "other";
export type SiteStatus = "active" | "closed";
export interface Site {
  id: string; version: number; code: string; name: string; kind: SiteKind; province_code: string | null; address: string;
  lat: number | null; lon: number | null; contact_name: string; contact_phone: string | null /* null: hidden from IT Operator (PDPA) */; status: SiteStatus;
  opened_on: string | null; closed_on: string | null; close_reason: string; notes: string; sort: number; created_at: string;
  /** devices at the site (not deleted), and how many of them are registered company assets */
  devices: number; assets: number;
  /** of `devices`, showing ขัดข้อง / เฝ้าระวัง now (monitoring) */
  down?: number; warn?: number;
  /** UX.57: false = outside the user's sites; the counts are then 0 and mean nothing */
  in_scope?: boolean;
}
export type SiteIn = Partial<Pick<Site, "kind" | "province_code" | "address" | "lat" | "lon" | "contact_name" | "contact_phone"
  | "opened_on" | "notes" | "sort">> & { code: string; name: string };

export const HQ_ID = "00000000-0000-0000-0000-000000000001";
export const SITE_KIND_TH: Record<SiteKind, string> = {
  hq: "สำนักงานใหญ่", construction: "ไซต์งาน/โครงการ", branch: "สำนักงานสาขา", warehouse: "โกดัง", other: "อื่น ๆ",
};
export const SITE_STATUS_TH: Record<SiteStatus, string> = { active: "เปิดอยู่", closed: "จบแล้ว" };

const one = (id: string) => `/sites/${encodeURIComponent(id)}`;
export const sitesApi = {
  list: () => api.get<Site[]>("/sites"),
  get: (id: string) => api.get<Site>(one(id)),
  create: (body: SiteIn) => api.post<Site>("/sites", body),
  update: (id: string, body: Partial<SiteIn> & { version: number }) => api.patch<Site>(one(id), body),
  close: (id: string, body: { version: number; closed_on: string; reason: string; transfer_to_site_id?: string }) => api.post<Site>(`${one(id)}/close`, body),
  reopen: (id: string, version: number) => api.post<Site>(`${one(id)}/reopen`, { version }),
};

/** A transfer slip TR-2569-0001 (§38.4, ST.4): the only way devices change site. */
export interface SiteTransfer {
  id: string; no: string; from_site_id: string; to_site_id: string; transfer_on: string; reason: string; sender: string;
  receiver: string; note: string; created_at: string; cancelled_at: string | null;
  /** made by this shipping slip (SHP-…): undone through the slip, not here */
  items: { asset_id: string; from_floor_id: string | null; from_label: string }[];
}
export interface SiteTransferIn {
  from_site_id: string; to_site_id: string; asset_ids: string[]; transfer_on?: string; reason?: string; sender?: string;
  receiver?: string; note?: string;
}
const tr = (id: string) => `/site-transfers/${encodeURIComponent(id)}`;
export const transfersApi = {
  list: (site?: string) => api.get<Page<SiteTransfer>>(`/site-transfers${site ? `?site=${encodeURIComponent(site)}` : ""}`),
  get: (id: string) => api.get<SiteTransfer>(tr(id)),
  create: (body: SiteTransferIn) => api.post<SiteTransfer>("/site-transfers", body),
  cancel: (id: string, reason: string) => api.post<SiteTransfer>(`${tr(id)}/cancel`, { reason }),
  slipUrl: (id: string) => `/api/v1${tr(id)}/slip.pdf`,
};
