/** Words and colours for monitoring status. */
import type { StatusName } from "../api/monitor";
import type { Status as SceneStatus } from "../scene/models";

export const STATUS_TH: Record<StatusName | "unmonitored", string> = {
  ok: "ปกติ", warn: "ช้า/เตือน", down: "ล่ม", nodata: "ไม่มีข้อมูล", maintenance: "ปิดปรับปรุง", unmonitored: "ไม่ได้ตั้ง monitor",
};

/** the 3D view's LED names */
export const sceneStatus = (s: StatusName | undefined): SceneStatus =>
  s === "maintenance" ? "maint" : s ?? "nodata";
