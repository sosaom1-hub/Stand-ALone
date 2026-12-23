/** Words and values for the history list. Everything here ends up in textContent. */
import type { Revision } from "../api/revisions";
import { IS_ASSET, LIFECYCLE, MOUNT, dateOnly, dateTime } from "./format";

export const ENTITY_TH: Record<string, string> = {
  asset: "อุปกรณ์", placement: "ตำแหน่ง", room: "ห้อง", fixture: "วัตถุบนผัง", floor: "ชั้น", monitor_check: "การตรวจ", network_link: "สายเชื่อมต่อ",
};
export const ACTION_TH: Record<string, string> = {
  create: "เพิ่ม", update: "แก้ไข", delete: "ลบ", restore: "กู้คืน", revert: "ย้อนกลับ",
};
export const FIELD_TH: Record<string, string> = {
  name: "ชื่อ", asset_code: "รหัสทรัพย์สิน", vendor: "ผู้ผลิต", model: "รุ่น", serial_no: "Serial No.",
  service_tag: "Service Tag", ip_address: "IP Address", mac_address: "MAC Address", hostname: "Hostname",
  os_firmware: "OS / Firmware", custodian: "ผู้ดูแล", purchase_date: "วันที่ซื้อ", invoice_no: "อ้างอิงใบกำกับภาษี", invoice_date: "วันที่ใบกำกับภาษี", warranty_end: "หมดประกัน",
  purchase_price: "ราคา (บาท)", notes: "หมายเหตุ", lifecycle: "การใช้งาน", is_asset: "สถานะทรัพย์สิน",
  department_id: "หน่วยงาน", type_code: "ประเภท", extra: "ข้อมูลเพิ่มเติม", look: "รูปลักษณ์ 3D", deleted_at: "ลบเมื่อ",
  delete_reason: "เหตุผลที่ลบ", deleted_by_id: "ผู้ลบ", mode: "รูปแบบการวาง", floor_id: "ชั้น", room_id: "ห้อง",
  x_m: "ตำแหน่ง X (ม.)", y_m: "ตำแหน่ง Y (ม.)", z_m: "ความสูงจากพื้น (ม.)", rotation_deg: "การหมุน (องศา)",
  mount: "การติดตั้ง", container_id: "อยู่ในตู้", u_start: "U เริ่ม", u_height: "จำนวน U",
  local_x_m: "ตำแหน่งในตู้ X", local_y_m: "ตำแหน่งในตู้ Y", local_z_m: "ตำแหน่งในตู้ Z",
  polygon: "รูปห้อง", kind: "ชนิด", color: "สี", label_th: "ป้าย (ไทย)", label_en: "ป้าย (อังกฤษ)", label_x_m: "ตำแหน่งป้าย (x)", label_y_m: "ตำแหน่งป้าย (y)",
  w_m: "กว้าง (ม.)", d_m: "ลึก (ม.)", h_m: "สูง (ม.)", props: "ค่าอื่นๆ", level: "ชั้นที่", width_m: "กว้าง (ม.)",
  depth_m: "ลึก (ม.)", height_m: "สูง (ม.)", sort: "ลำดับ", target: "เป้าหมาย", port: "พอร์ต", path: "Path",
  interval_s: "ตรวจทุก (วินาที)", timeout_ms: "Timeout (ms)", fail_threshold: "ล้มกี่ครั้งถึงแจ้ง",
  warn_latency_ms: "เตือนเมื่อช้ากว่า (ms)", enabled: "เปิดใช้",
};
/** changes every time someone saves; the "who" is already in the row's header */
const NOISE = new Set(["updated_by_id"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STAMP = /^\d{4}-\d{2}-\d{2}T/;

export function fmtValue(field: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return field === "is_asset" ? IS_ASSET(v) : v ? "ใช่" : "ไม่";
  if (typeof v === "object") {
    const s = JSON.stringify(v);
    return s.length > 80 ? s.slice(0, 79) + "…" : s;
  }
  const s = String(v);
  if (field === "lifecycle") return LIFECYCLE[s] ?? s;
  if (field === "mount") return MOUNT[s] ?? s;
  if (UUID.test(s)) return "#" + s.slice(0, 8); // another row: its id is all we have here
  if (DATE.test(s)) return dateOnly(s);
  if (STAMP.test(s)) return dateTime(s);
  return s;
}

export interface DiffRow { field: string; label: string; before: string; after: string }
export function diffRows(r: Pick<Revision, "before" | "after" | "changed">): DiffRow[] {
  return r.changed.filter((f) => !NOISE.has(f)).map((f) => ({
    field: f, label: FIELD_TH[f] ?? f, before: fmtValue(f, r.before?.[f]), after: fmtValue(f, r.after?.[f]),
  }));
}
