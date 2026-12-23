/**
 * "ระบบกำลังกู้คืนฐานข้อมูล" for everyone with the app open (P6.12c): while a restore swaps the database the
 * API refuses writes, so say it before someone loses what they typed. It asks `/health` on mount, every `everyMs`
 * (often, while the banner is up), and stops for good once it leaves the page. A failed check changes nothing:
 * the server may be in the middle of the swap.
 *
 * The same check finds a new release: web01 (pages) and api01 (API) are upgraded one after the other,
 * and a page built for another release than the API's may send what it no longer takes. `reload` then asks to
 * reload. The build names its release with VITE_RELEASE (release.sh); a working copy is "dev" on both sides.
 */
import { h } from "../lib/dom";
import { button, icon } from "./kit";
import "../styles/maintenance.css";

const PAGE_RELEASE = (import.meta.env["VITE_RELEASE"] as string | undefined) || "dev";

export function createMaintenanceBanner(o: { everyMs?: number; duringMs?: number; release?: string } = {}) {
  const release = o.release ?? PAGE_RELEASE;
  const everyMs = o.everyMs ?? 30_000;
  const duringMs = o.duringMs ?? 5_000;
  const el = h("div", { class: "maint-banner", role: "status", hidden: true },
    icon("database", { size: 16 }),
    h("span", {}, h("b", {}, "กำลังกู้คืนฐานข้อมูล"), " — ดูข้อมูลได้ แต่แก้ไขไม่ได้ชั่วคราว (ไม่กี่นาที) · เสร็จแล้วต้องเข้าสู่ระบบใหม่"));
  const reload = h("div", { class: "maint-banner maint-release", role: "status", hidden: true },
    icon("rotate", { size: 16 }), h("span", {}, h("b", {}, "มีรุ่นใหม่"), " — กดรีโหลดเพื่อใช้รุ่นล่าสุด (สิ่งที่พิมพ์ค้างไว้จะหาย)"),
    button({ label: "รีโหลด", size: "sm", onClick: () => location.reload() }));
  let timer = 0;
  let started = false;

  async function check(): Promise<void> {
    try {
      const r = await fetch("/api/v1/health", { credentials: "same-origin" });
      const body = (await r.json()) as { maintenance?: unknown; release?: unknown };
      if (typeof body.maintenance === "boolean") el.hidden = !body.maintenance;
      if (typeof body.release === "string" && body.release !== release) reload.hidden = false; // stays until reloaded
    } catch { /* keep what is shown */ }
  }

  function loop(): void {
    window.clearTimeout(timer);
    if (started && !el.isConnected) return; // left the page (logout): stop for good
    started = true;
    timer = window.setTimeout(() => {
      if (!el.isConnected) return;
      void check().then(loop);
    }, el.hidden ? everyMs : duringMs);
  }

  void Promise.resolve().then(check).then(loop); // at once: someone may open the app mid-restore
  return { el, reload, check: async () => { await check(); loop(); } };
}
