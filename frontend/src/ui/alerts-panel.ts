/**
 * Sidebar "แจ้งเตือน" tab: open alerts first, then acknowledged ones.
 * Acknowledge = "I'm on it"; close by hand asks twice (it reopens if the device is still down).
 * Alert text comes from asset names, so it is always set as text.
 */
import { ApiError } from "../api/client";
import { type Alert, type MaintenanceWindow, monitorApi } from "../api/monitor";
import { alertLinkPath } from "../lib/alert-link";
import { h } from "../lib/dom";
import { byWhen } from "../lib/format";
import { button, icon } from "./kit";
import { windowForm, windowRow } from "./maintenance";
import { createNotifySettings } from "./notify-settings";

const SEV_TH: Record<Alert["severity"], string> = { down: "ล่ม", warn: "ช้า", info: "แจ้ง" };

export function createAlertsPanel(o: {
  canAck: boolean;
  /** monitoring.config: may put the floor into maintenance */
  canConfig: boolean;
  /** notify.manage (Admin): alerts by email — sender, recipients, test mail (Phase 8) */
  canNotify?: boolean;
  onOpen: (assetId: string) => void;
  onChanged: () => Promise<void>;
}) {
  let alerts: Alert[] = [];
  let alive = true;
  const msg = h("p", { class: "err", role: "alert", hidden: true });
  const body = h("div", { class: "al-list" });
  const floorBox = h("details", { class: "floor-mw", hidden: true });
  const el = h("div", { class: "alerts-panel" }, msg, body, floorBox, 
    o.canNotify ? createNotifySettings().el : null);
  const say = (t: string | null) => { msg.textContent = t ?? ""; msg.hidden = !t; };

  async function act(fn: () => Promise<unknown>): Promise<void> {
    say(null);
    try {
      await fn();
      await o.onChanged();
    } catch (e) {
      say(e instanceof ApiError ? e.message : "ทำรายการไม่สำเร็จ");
    }
  }

  function item(a: Alert): HTMLElement {
    const lines = a.detail.split("\n");
    // a link cannot sit inside the open button, so it follows it; same-origin /clients path only (alertLinkPath)
    const links = lines.flatMap((l) => alertLinkPath(l) ?? []).map((path) => {
      const go = h("a", { class: "al-link", href: path, "data-alert-link": "" }, "ดูรายการทั้งหมด");
      go.addEventListener("click", (e) => { e.preventDefault(); location.assign(path); });
      return go;
    });
    const open = h("button", { type: "button", class: "al-open", title: "ไปที่อุปกรณ์" },
      h("i", { class: "dot " + a.severity, "aria-hidden": "true" }),
      h("span", { class: "al-text" }, h("b", {}, a.title), h("small", {}, lines.filter((l) => !alertLinkPath(l)).join("\n"))));
    open.addEventListener("click", () => o.onOpen(a.asset_id));
    const meta = h("small", { class: "al-meta" }, `${SEV_TH[a.severity]} · เปิด ${byWhen(null, a.opened_at)}`,
      a.state === "ack" ? ` · รับทราบโดย ${a.acked_by_name ?? "-"}` : "", a.note ? ` · ${a.note}` : "");
    const acts: Node[] = [];
    if (o.canAck) {
      if (a.state === "open") {
        const ack = button({ label: "รับทราบ", icon: "check", size: "sm", variant: "secondary", onClick: () => void act(() => monitorApi.ack(a.id)) });
        ack.dataset["act"] = "ack";
        acts.push(ack);
      }
      let armed = false;
      const res = button({ label: "ปิดแจ้งเตือน", size: "sm", variant: "ghost", onClick: () => {
        if (!armed) {
          armed = true;
          const l = res.querySelector(".k-btn-label");
          if (l) l.textContent = "ยืนยันปิด?";
          res.dataset["variant"] = "danger";
          res.title = "ถ้าอุปกรณ์ยังมีปัญหา ระบบจะเปิดแจ้งเตือนใหม่ในการตรวจรอบถัดไป";
          return;
        }
        void act(() => monitorApi.resolve(a.id));
      } });
      res.dataset["act"] = "resolve";
      acts.push(res);
    }
    return h("article", { class: "al " + a.state, "data-alert": a.id }, open, ...links, meta,
      acts.length ? h("div", { class: "al-acts" }, ...acts) : null);
  }

  function render(): void {
    const sorted = [...alerts].sort((x, y) => (x.state === y.state ? y.opened_at.localeCompare(x.opened_at) : x.state === "open" ? -1 : 1));
    const off = alive ? null : h("p", { class: "monitor-off" }, icon("alert", { size: 16 }),
      " ตัวตรวจไม่ทำงาน — สถานะบนผังอาจไม่เป็นปัจจุบัน (รัน: uv run python -m app.monitor)");
    body.replaceChildren(...[off, ...(sorted.length ? sorted.map(item)
      : [h("p", { class: "empty" }, icon("check", { size: 16 }), " ไม่มีแจ้งเตือนที่ต้องดูแล")])].filter((x): x is HTMLElement => x !== null));
  }

  let floorKey = "";
  return {
    el,
    /** this floor's maintenance windows (and the form, for monitoring.config) */
    setFloor(floor: { id: string; name: string } | null, windows: MaintenanceWindow[]): void {
      if (!floor) { floorBox.hidden = true; return; }
      const mine = windows.filter((w) => w.floor_id === floor.id);
      const key = floor.id + "|" + mine.map((w) => w.id).join(",");
      floorBox.hidden = !mine.length && !o.canConfig;
      if (key === floorKey) return; // unchanged: keep a half-typed reason
      floorKey = key;
      const open = floorBox.open || mine.length > 0;
      floorBox.replaceChildren(h("summary", {}, `ปิดปรับปรุงทั้ง${floor.name}` + (mine.length ? ` (${mine.length})` : "")),
        ...mine.map((w) => windowRow(w, o.canConfig, act)),
        ...(o.canConfig ? [windowForm({ floor_id: floor.id }, act, "เริ่มปิดปรับปรุงทั้งชั้น")] : []));
      floorBox.open = open;
    },
    set(next: Alert[], monitorAlive: boolean): void { alerts = next; alive = monitorAlive; render(); },
    openCount: () => alerts.filter((a) => a.state === "open").length,
  };
}
