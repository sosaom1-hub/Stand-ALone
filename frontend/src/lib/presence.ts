import type { Online } from "../api/presence";

const LEADING_VOWEL = /^[เ-ไ]+/u; // เ แ โ ใ ไ come before the consonant they belong to

/** "สมชาย ใจดี" → "สจ", "เอกชัย" → "อ", "somchai jaidee" → "SJ" */
export function initials(name: string): string {
  const out = name.trim().split(/\s+/u).filter(Boolean).slice(0, 2)
    .map((w) => [...w.replace(LEADING_VOWEL, "")][0] ?? "").join("").toUpperCase();
  return out || "?";
}

const VIEWS: Record<string, string> = { dashboard: "ภาพรวม", users: "จัดการผู้ใช้", import: "นำเข้าข้อมูล", reports: "รายงาน", history: "ประวัติ", audit: "Audit Log", database: "ฐานข้อมูล", software: "Software", sites: "ไซต์งาน", people: "พนักงานเข้า-ออก", floor: "ผังชั้น" };
export function placeOf(p: Online): string {
  if (p.view === "floor" && p.floor_name) return p.floor_name;
  return (p.view && VIEWS[p.view]) || "—";
}

/** floor id → the people actively on it (idle people have stepped away, so they aren't "looking") */
export function viewersByFloor(list: Online[]): Map<string, Online[]> {
  const m = new Map<string, Online[]>();
  for (const p of list) {
    if (p.state !== "active" || p.view !== "floor" || !p.floor_id) continue;
    m.set(p.floor_id, [...(m.get(p.floor_id) ?? []), p]);
  }
  return m;
}
