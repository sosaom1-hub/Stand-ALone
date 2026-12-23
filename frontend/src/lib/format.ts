/** device type groups (q-type-category), in the order the type filter shows them */
export const TYPE_CATEGORY: Record<string, string> = {
  network: "เครือข่าย", server: "เซิร์ฟเวอร์และจัดเก็บ", computer: "คอมพิวเตอร์และอุปกรณ์ต่อพ่วง", security: "ความปลอดภัย",
  comms: "สื่อสาร", facility: "ระบบอาคาร / ห้อง Server", other: "อื่น ๆ",
};
export const LIFECYCLE: Record<string, string> = {
  in_use: "ใช้งาน", spare: "สำรอง", in_repair: "ส่งซ่อม", retired: "เลิกใช้", disposed: "จำหน่ายแล้ว",
};
/** pill colour per use state (styles.css .pill[data-tone]) */
export const LIFECYCLE_TONE: Record<string, string> = {
  in_use: "ok", spare: "accent", in_repair: "warn", retired: "muted", disposed: "down",
};
export const MOUNT: Record<string, string> = { floor: "วางพื้น", desk: "บนโต๊ะ", wall: "ติดผนัง", ceiling: "ติดเพดาน" };
export const EVENT: Record<string, string> = {
  created: "เพิ่มอุปกรณ์", updated: "แก้ไขข้อมูล", moved: "ย้ายตำแหน่ง", deleted: "ลบ", restored: "กู้คืน",
  lifecycle_changed: "เปลี่ยนสถานะการใช้งาน", imported: "นำเข้าข้อมูล", asset_flag_changed: "เปลี่ยนสถานะทรัพย์สิน",
  reverted: "ย้อนรายการจากประวัติ", site_transferred: "โอนย้ายไซต์",
};
/** — a plain flag the IT team sets per item; unrelated to the asset code. */
export const IS_ASSET = (v: boolean) => (v ? "เป็นทรัพย์สิน" : "ไม่เป็นทรัพย์สิน");

/** "แสดง 500 จาก 812 รายการล่าสุด …" when a capped list left some out, else "" — never cut silently. */
export const shownOf = (shown: number, total: number) => (total > shown
  ? `แสดง ${shown.toLocaleString("th-TH")} จาก ${total.toLocaleString("th-TH")} รายการล่าสุด — ค้นหาหรือกรองเพื่อดูที่เหลือ` : "");

export const uRange = (lo: number, hi: number) => (lo === hi ? `U${lo}` : `U${lo}–U${hi}`);

const TZ = "Asia/Bangkok";
const DT = new Intl.DateTimeFormat("th-TH", { timeZone: TZ, day: "numeric", month: "short", year: "numeric",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** "10 พ.ย. 2569 09:12" — Buddhist-era year, Bangkok time, whatever the browser's own zone. */
export function dateTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  const p = Object.fromEntries(DT.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p["day"]} ${p["month"]} ${p["year"]} ${p["hour"]}:${p["minute"]}`;
}

/** "สมชาย · 10 พ.ย. 2569 09:12" */
export const byWhen = (who: string | null | undefined, iso: string | null | undefined) =>
  (who ? who + " · " : "") + dateTime(iso);

/** "2026-12-02": today's date for a date input, as the Bangkok calendar day */
export const today = (): string => new Date().toLocaleDateString("sv-SE", { timeZone: TZ });
/** "2026-12-04" (or a timestamp) → "4 ธ.ค. 2569" */
export const thaiDate = (d: string): string =>
  new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" });

export function dateOnly(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00");
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("th-TH", { dateStyle: "medium" });
}

const DTS = new Intl.DateTimeFormat("th-TH", { timeZone: TZ, day: "numeric", month: "short", year: "numeric",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

/** "11 พ.ย. 2569 · 14:32:05" — the dashboard's "data as of". */
export function dateTimeSec(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  const p = Object.fromEntries(DTS.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p["day"]} ${p["month"]} ${p["year"]} · ${p["hour"]}:${p["minute"]}:${p["second"]}`;
}
