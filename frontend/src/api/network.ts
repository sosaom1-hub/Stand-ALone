/** Cables between devices: which port of which device joins which other device. */
import { api } from "./client";

export type Medium = "utp" | "fiber" | "other";
/** A cable seen from one device: `port` is this device's, `peer_*` the other end's. */
export interface LinkSide {
  id: string; version: number; end: "a" | "b"; port: string | null;
  peer_id: string; peer_name: string; peer_code: string | null; peer_type_code: string; peer_port: string | null;
  peer_status: string | null; medium: Medium; vlan: string | null; note: string; created_at: string;
}
export interface PortSlot {
  port: string; link_id: string | null; peer_id: string | null; peer_name: string | null; peer_port: string | null; peer_status: string | null;
}
export interface Hop { asset_id: string; name: string; type_code: string; port_in: string | null; port_out: string | null }
export interface AssetLinks { asset_id: string; port_count: number; links: LinkSide[]; ports: PortSlot[]; route: Hop[] }
export interface LinkIn {
  a_asset_id: string; a_port: string; b_asset_id: string; b_port: string | null; medium: Medium; vlan: string | null; note: string;
}
export interface Link {
  id: string; version: number; a_asset_id: string; a_port: string; b_asset_id: string; b_port: string | null;
  medium: Medium; vlan: string | null; note: string; created_at: string;
}
export type LinkPatch = Partial<Pick<Link, "a_port" | "b_port" | "medium" | "vlan" | "note">> & { version: number };

const asset = (id: string) => `/assets/${encodeURIComponent(id)}`;
const link = (id: string) => `/links/${encodeURIComponent(id)}`;
export const networkApi = {
  ofAsset: (assetId: string) => api.get<AssetLinks>(`${asset(assetId)}/links`),
  create: (body: LinkIn) => api.post<Link>("/links", body),
  update: (id: string, body: LinkPatch) => api.patch<Link>(link(id), body),
  remove: (id: string, version: number) => api.post(`${link(id)}/remove`, { version }),
  setPorts: (assetId: string, port_count: number) =>
    api.put<{ asset_id: string; port_count: number; version: number }>(`${asset(assetId)}/ports`, { port_count }),
  portsXlsxUrl: (assetId: string) => `/api/v1${asset(assetId)}/ports.xlsx`,
};
