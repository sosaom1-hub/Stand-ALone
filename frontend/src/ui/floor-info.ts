/**
 * Sidebar "ข้อมูล": about the open floor, built to be read in one look.
 *  1. a card with the floor's own plan in miniature, its name, building, size and area;
 *  2. four counts (rooms, devices, racks, furniture);
 *  3. "ความพร้อมของข้อมูล": devices still waiting to be placed here, and (Admin) how old the last backup is —
 *     each a line with an icon, words and a tone (never colour alone);
 *  4. shortcuts to the pages the user may open, each saying what it is for;
 *  5. which version the server runs, only after login: the login page reveals nothing.
 */
import type { FloorDetail } from "../api/types";
import { h } from "../lib/dom";
import { ageText, summarize } from "../lib/floor-summary";
import { type IconName, icon } from "./kit";
import { floorThumb } from "./kit/chart/floor-thumb";

export interface FloorInfoLink { id: string; label: string; icon: IconName; onClick: () => void; desc?: string }
export interface FloorInfoDeps {
  building: () => string | null;
  /** devices waiting to be placed on this floor */
  waiting: (d: FloorDetail) => Promise<number>;
  /** omitted when the user may not place devices */
  onWaiting?: () => void;
  links: FloorInfoLink[];
  /** omitted unless the user may see backups (Admin) */
  lastBackup?: () => Promise<string | null>;
  /** the running release, from `/api/v1/health` */
  version?: () => Promise<{ version: string; git_sha: string }>;
  now?: () => Date;
}

/** a nightly backup should never be older than this */
const BACKUP_STALE_H = 26;
const m = (v: number) => `${Math.round(v * 10) / 10}`;

export function createFloorInfo(deps: FloorInfoDeps) {
  const el = h("div", { class: "fi" });
  let seq = 0;

  /** one line of "ความพร้อมของข้อมูล" */
  function line(key: string, tone: "ok" | "warn" | "muted", ic: IconName, title: string, sub: string | null, action?: HTMLElement): HTMLElement {
    return h("div", { class: "fi-line", [`data-${key}`]: "", "data-tone": tone },
      h("span", { class: "fi-line-ic" }, icon(ic)),
      h("span", { class: "fi-line-tx" }, h("b", {}, title), sub ? h("span", {}, sub) : null),
      action ?? null);
  }

  async function update(d: FloorDetail): Promise<void> {
    const mine = ++seq;
    const sm = summarize(d, [], []);
    const area = Math.round(d.floor.width_m * d.floor.depth_m);

    const plan = h("div", { class: "fi-plan", style: `aspect-ratio:${d.floor.width_m} / ${d.floor.depth_m}` }, floorThumb(d));
    const hero = h("section", { class: "fi-hero" }, plan,
      h("div", { class: "fi-hero-tx" },
        h("h3", {}, d.floor.name),
        h("p", { class: "fi-sub" }, [deps.building(), `ชั้น ${d.floor.level}`].filter(Boolean).join(" · ")),
        h("p", { class: "fi-size", "data-info": "size" }, `${m(d.floor.width_m)} × ${m(d.floor.depth_m)} ม. · สูง ${m(d.floor.height_m)} ม. · ${area} ตร.ม.`)));

    const stat = (key: string, ic: IconName, n: number, label: string) =>
      h("div", { class: "fi-stat", "data-info": key }, h("span", { class: "fi-stat-ic" }, icon(ic)), h("b", {}, String(n)), h("span", {}, label));
    const stats = h("div", { class: "fi-stats" },
      stat("rooms", "pentagon", sm.rooms, "ห้อง"), stat("devices", "monitor", sm.devices, "อุปกรณ์บนผัง"),
      stat("racks", "server-cog", sm.racks, "ตู้ Rack"), stat("decor", "leaf", sm.decor, "เฟอร์นิเจอร์/ของแต่ง"));

    const readiness = h("section", { class: "fi-ready" }, h("p", { class: "fo-sec-h" }, "ความพร้อมของข้อมูล"),
      line("waiting", "muted", "package", "กำลังนับอุปกรณ์ที่รอวาง…", null),
      ...(deps.lastBackup ? [line("backup", "muted", "database", "กำลังดู backup…", null)] : []));

    const links = deps.links.map((l) => {
      const b = h("button", { type: "button", class: "fi-link", "data-link": l.id },
        h("span", { class: "fi-link-ic" }, icon(l.icon)),
        h("span", { class: "fi-link-tx" }, h("b", {}, l.label), l.desc ? h("span", {}, l.desc) : null));
      b.addEventListener("click", l.onClick);
      return b;
    });

    el.replaceChildren(...[hero, stats, readiness,
      links.length ? h("nav", { class: "fi-links", "aria-label": "ทางลัด" }, h("p", { class: "fo-sec-h" }, "ทางลัด"), h("div", { class: "fi-link-grid" }, ...links)) : null,
    ].filter((x): x is HTMLElement => x !== null));

    const [waiting, backup, ver] = await Promise.all([
      deps.waiting(d).catch(() => null),
      deps.lastBackup ? deps.lastBackup().catch(() => undefined) : Promise.resolve(undefined),
      deps.version ? deps.version().catch(() => null) : Promise.resolve(null),
    ]);
    if (mine !== seq) return; // another floor was opened meanwhile
    if (ver && typeof ver.version === "string") { // health of an older server may lack it
      el.append(h("p", { class: "fi-version", "data-version": "" },
        ver.version === "dev" ? "เวอร์ชันพัฒนา (dev)" : `เวอร์ชัน ${ver.version}${ver.git_sha ? ` · ${ver.git_sha.slice(0, 7)}` : ""}`));
    }

    let waitingLine: HTMLElement;
    if (waiting === null) waitingLine = line("waiting", "muted", "package", "นับอุปกรณ์ที่รอวางไม่ได้", "ลองเปิดแท็บนี้อีกครั้ง");
    else if (waiting === 0) waitingLine = line("waiting", "ok", "check", "ไม่มีอุปกรณ์รอวางในชั้นนี้", "ทุกอุปกรณ์ของชั้นนี้อยู่บนผังแล้ว");
    else {
      let go: HTMLElement | undefined;
      if (deps.onWaiting) {
        go = h("button", { type: "button", class: "k-btn", "data-size": "sm" }, "วางเลย");
        go.addEventListener("click", deps.onWaiting);
      }
      waitingLine = line("waiting", "warn", "package", `รอวางในชั้นนี้ ${waiting} รายการ`, "อุปกรณ์ในทะเบียนที่ยังไม่อยู่บนผัง", go);
    }
    readiness.querySelector("[data-waiting]")?.replaceWith(waitingLine);

    if (deps.lastBackup) {
      const now = deps.now?.() ?? new Date();
      const old = typeof backup === "string" && (now.getTime() - new Date(backup).getTime()) / 3_600_000 > BACKUP_STALE_H;
      const b = backup === undefined ? line("backup", "muted", "database", "ดูสถานะ backup ไม่ได้", null)
        : backup === null ? line("backup", "warn", "alert", "ยังไม่มี backup", "สำรองได้ที่หน้าฐานข้อมูล")
        : line("backup", old ? "warn" : "ok", old ? "alert" : "database", `backup ล่าสุด ${ageText(backup, now)}`,
          old ? `เก่ากว่า ${BACKUP_STALE_H} ชั่วโมง — ตรวจ backup อัตโนมัติ` : "สำรองข้อมูลเป็นปัจจุบัน");
      readiness.querySelector("[data-backup]")?.replaceWith(b);
    }
  }

  return { el, update };
}
