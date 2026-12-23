import type { Asset, AssetType, FloorDetail } from "../src/api/types";

export const TYPES: AssetType[] = [
  ["rack", "ตู้ Rack", "🗄️", true, false, null], ["switch", "สวิตช์", "🔀", false, true, 1],
  ["access_point", "Access Point", "📶", false, false, null], ["pc", "คอมพิวเตอร์ (PC)", "💻", false, false, null],
].map(([code, name_th, icon, is_container, rack_mountable, u], i) => ({
  code: code as string, name_th: name_th as string, name_en: code as string, icon: icon as string, color: "#38bdf8",
  default_w_m: .44, default_d_m: .3, default_h_m: .1, rack_mountable: rack_mountable as boolean,
  default_u_height: u as number | null, is_container: is_container as boolean, monitorable: true,
  default_check: "icmp", is_active: true, sort: i,
}));

const brief = (id: string, name: string, type_code: string) =>
  ({ id, name, type_code, asset_code: null, vendor: null, model: null, lifecycle: "in_use", ip_address: null });
const pl = (asset_id: string, p: Record<string, unknown>) => ({
  asset_id, mode: "floor", floor_id: "f1", room_id: null, room_name: null, x_m: null, y_m: null, z_m: 0,
  rotation_deg: 0, mount: null, container_id: null, u_start: null, u_height: null,
  local_x_m: null, local_y_m: null, local_z_m: null, version: 1, ...p,
});

export const FLOOR: FloorDetail = {
  floor: { id: "f1", building_id: "b1", level: 1, name: "ชั้น 1", width_m: 24.3, depth_m: 12.2, height_m: 2.7, version: 1 },
  rooms: [{ id: "r1", floor_id: "f1", name: "ห้องระบบไฟ", kind: "electrical", polygon: [[0, 1], [4, 1], [4, 7], [0, 7]],
            color: "#cde3f0", label_th: null, label_en: null, label_x_m: null, label_y_m: null, version: 1 }],
  fixtures: [],
  assets: [
    { asset: brief("rack", "ตู้ Rack 9U", "rack"), placement: pl("rack", { x_m: 2.4, y_m: 6.7, room_id: "r1", room_name: "ห้องระบบไฟ" }) },
    { asset: brief("sw1", "Cisco Switch #1", "switch"), placement: pl("sw1", { mode: "rack_u", floor_id: null, container_id: "rack", u_start: 9, u_height: 1 }) },
    { asset: { ...brief("ap1", "Aruba AP #1", "access_point"), ip_address: "192.0.2.21" }, placement: pl("ap1", { x_m: 12, y_m: 8 }) },
    { asset: brief("pc1", "PC <script>", "pc"), placement: pl("pc1", { x_m: 12, y_m: 3 }) },
  ],
  racks: { rack: 9 },
} as unknown as FloorDetail;

export const AP: Asset = {
  id: "ap1", name: "Aruba AP #1", type_code: "access_point", asset_code: "EQ-AP-1", vendor: "Aruba", model: "AP-515",
  lifecycle: "in_use", ip_address: "192.0.2.21", serial_no: "CNKX1234", service_tag: null, hostname: null,
  mac_address: null, os_firmware: null, custodian: null, purchase_date: null, warranty_end: null, purchase_price: null,
  invoice_no: null, invoice_date: null,
  notes: "<b>ห้ามถอด</b>", deleted_at: null, delete_reason: null, version: 3, created_at: "2026-11-10T06:00:00Z",
  updated_at: "2026-11-10T06:00:00Z", created_by: null, updated_by: null,
  is_asset: true, created_by_name: null, updated_by_name: null,
};
