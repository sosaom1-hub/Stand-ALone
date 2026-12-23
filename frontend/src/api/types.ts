/** Shapes returned by the backend (see backend/app/schemas). */

export interface UserRef { id: string; username: string; display_name: string }

export interface AssetType {
  code: string; name_th: string; name_en: string; icon: string; color: string;
  /** the type filter's group (q-type-category): network · server · computer · security · comms · facility · other */
  category?: string;
  default_w_m: number; default_d_m: number; default_h_m: number;
  rack_mountable: boolean; default_u_height: number | null; is_container: boolean;
  monitorable: boolean; default_check: string | null; is_active: boolean; sort: number;
}

export interface AssetBrief {
  id: string; name: string; type_code: string; asset_code: string | null; vendor: string | null;
  model: string | null; lifecycle: string; ip_address: string | null;
  /** the 3D look when a type has more than one (printer: "mfp" = floor-standing copier); null = guess from the name */
  look?: Look | null;
}

export type Look = "mfp" | "standard";

export interface Asset extends AssetBrief {
  serial_no: string | null; service_tag: string | null; hostname: string | null; mac_address: string | null;
  os_firmware: string | null; custodian: string | null; holder?: { id: string; emp_code: string | null; full_name: string; full_name_en?: string } | null; purchase_date: string | null; warranty_end: string | null;
  invoice_no: string | null; invoice_date: string | null;
  purchase_price: string | null; notes: string | null; deleted_at: string | null; delete_reason: string | null;
  version: number; created_at: string; updated_at: string; created_by: UserRef | null; updated_by: UserRef | null;
  is_asset: boolean; created_by_name: string | null; updated_by_name: string | null;
  /** the site it is at (head office unless it names another) */
  site_id?: string;
}

export type PlacementMode = "floor" | "rack_u" | "container" | "unplaced";
export interface Placement {
  asset_id: string; mode: PlacementMode; floor_id: string | null; room_id: string | null; room_name: string | null;
  x_m: number | null; y_m: number | null; z_m: number | null; rotation_deg: number | null; mount: string | null;
  container_id: string | null; u_start: number | null; u_height: number | null;
  local_x_m: number | null; local_y_m: number | null; local_z_m: number | null; version: number;
}

export interface PlacedAsset { asset: AssetBrief; placement: Placement }

export interface Floor {
  id: string; building_id: string; level: number; name: string;
  width_m: number; depth_m: number; height_m: number; version: number;
}
export interface Building { id: string; code: string; name: string; floors: Floor[]; site_id?: string }

export interface Room {
  id: string; floor_id: string; name: string; kind: string; polygon: [number, number][];
  color: string | null; label_th: string | null; label_en: string | null;
  /** where the name label sits when placed by hand; both null = automatic */
  label_x_m: number | null; label_y_m: number | null; version: number;
}

export interface Fixture {
  id: string; floor_id: string; room_id: string | null; kind: string;
  x_m: number; y_m: number; z_m: number; w_m: number; d_m: number; h_m: number;
  rotation_deg: number; props: Record<string, unknown>; version: number;
}

export interface PlanImage {
  id: string; floor_id: string; url: string; filename: string; width_px: number | null; height_px: number | null;
  x_m: number; y_m: number; width_m: number; depth_m: number; opacity: number; is_active: boolean; version: number;
}

export interface FloorDetail {
  floor: Floor; rooms: Room[]; fixtures: Fixture[]; assets: PlacedAsset[];
  racks: Record<string, number | null>; // rack asset id -> U capacity
  rack_labels?: Record<string, RackLabel>; // rack asset id -> two-line label above it
  plan_image?: PlanImage | null;        // background plan
}

export interface RackLabel { title: string | null; subtitle: string | null }

export interface RackSlot { asset_id: string; name: string; type_code: string; u_start: number; u_height: number }
export interface RackView {
  asset: AssetBrief; u_capacity: number | null; used_u: number; slots: RackSlot[];
  free: [number, number][]; contents: { asset_id: string; name: string; type_code: string }[];
  title?: string | null; subtitle?: string | null;
}

export interface AssetEvent {
  id: string; at: string; kind: string; before: Record<string, unknown> | null;
  after: Record<string, unknown> | null; reason: string | null; user: UserRef | null;
}
