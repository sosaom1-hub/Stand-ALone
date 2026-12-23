/** How each fixture kind is drawn with the mouse and its default size. */
export type Gesture = "segment" | "rect" | "point";
export interface KindInfo {
  label: string; gesture: Gesture;
  d: number; h: number; z?: number; w?: number; // defaults (metres); h = null-ish → floor height
  fullHeight?: boolean;
}

export const FIXTURE_KINDS: Record<string, KindInfo> = {
  wall:       { label: "ผนัง",          gesture: "segment", d: 0.1,  h: 2.7, fullHeight: true },
  partition:  { label: "ฉากกั้น",        gesture: "segment", d: 0.08, h: 2.4 },
  glass_wall: { label: "ผนังกระจก",      gesture: "segment", d: 0.05, h: 2.7, fullHeight: true },
  door:       { label: "ประตู",          gesture: "segment", d: 0.1,  h: 2.1 },
  opening:    { label: "ช่องทางเข้า",     gesture: "segment", d: 0.1,  h: 2.1 },
  window:     { label: "หน้าต่าง",        gesture: "segment", d: 0.1,  h: 1.2, z: 0.9 },
  desk:       { label: "โต๊ะ",           gesture: "rect",    d: 0.7,  h: 0.75 },
  cabinet:    { label: "ตู้/ชั้นวาง",      gesture: "rect",    d: 0.5,  h: 1.8 },
  column:     { label: "เสา",            gesture: "point",   d: 0.4,  h: 2.7, w: 0.4, fullHeight: true },
  label:      { label: "ป้ายข้อความ",     gesture: "point",   d: 0.3,  h: 0.3, w: 1.2 },
};

export const ROOM_KINDS: Record<string, string> = {
  office: "สำนักงาน", electrical: "ห้องระบบไฟ", server: "ห้อง Server", meeting: "ห้องประชุม",
  storage: "ห้องเก็บของ", corridor: "ทางเดิน", other: "อื่น ๆ",
};

export const ROOM_COLORS: Record<string, string> = {
  office: "#e2e8f0", electrical: "#cde3f0", server: "#c7d2fe", meeting: "#fde68a",
  storage: "#e7e5e4", corridor: "#f1f5f9", other: "#e5e7eb",
};

export function fixtureText(kind: string, props: Record<string, unknown>): string {
  const v = kind === "label" ? props["text"] : props["label"];
  return typeof v === "string" ? v : "";
}
