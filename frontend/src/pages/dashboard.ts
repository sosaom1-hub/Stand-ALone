/**
 * "ภาพรวม" — the home page: when the data is from, KPIs that filter the asset table,
 * one card per floor, the newest alerts and changes, and the all-assets table underneath.
 * Refreshes every 30 s while the browser tab is visible. All values from the database are set as text.
 */
import type { User } from "../api/auth";
import { ApiError } from "../api/client";
import { type Summary, dashboardApi } from "../api/dashboard";
import { h } from "../lib/dom";
import { EVENT, byWhen, dateTimeSec } from "../lib/format";
import type { Filters } from "../lib/table-query";
import { icon, iconButton } from "../ui/kit";
import type { IconName } from "../ui/kit/icon";
import { IS_ASSET } from "../lib/format";
import { donut } from "../ui/kit/chart/donut";
import { statusSegs, stackedBars } from "../ui/kit/chart/stacked";
import { createAssetsPage } from "./assets";

const REFRESH_MS = 30_000;
const MONITOR_STALE_MS = 2 * 60_000; // "หยุดเกิน 2 นาที"

type Kpi = "all" | "ok" | "down" | "warn" | "alerts" | "warranty" | "not_asset";
/** one colour per card (tokens, so both themes work); the status ones match the charts */
const KPIS: { key: Kpi; label: string; icon: IconName; tone: string }[] = [
  { key: "all", label: "อุปกรณ์ทั้งหมด", icon: "package", tone: "accent" },
  { key: "ok", label: "ปกติ", icon: "check", tone: "ok" },
  { key: "down", label: "ขัดข้อง", icon: "alert", tone: "down" },
  { key: "warn", label: "เฝ้าระวัง", icon: "eye", tone: "warn" },
  { key: "alerts", label: "แจ้งเตือนเปิดอยู่", icon: "bell", tone: "orange" },
  { key: "warranty", label: "ประกันหมดใน 90 วัน", icon: "calendar", tone: "violet" },
  { key: "not_asset", label: "ไม่เป็นทรัพย์สิน", icon: "tag", tone: "teal" },
];

const ymd = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" }); // YYYY-MM-DD, Thai calendar day

/** The table filters a KPI card stands for (null = not a table filter). */
export function kpiFilters(k: Kpi, now = new Date()): Partial<Filters> | null {
  switch (k) {
    case "all": return {};
    case "ok": return { status: "ok" };
    case "down": return { status: "down" };
    case "warn": return { status: "warn" };
    case "not_asset": return { is_asset: "false" };
    case "warranty": // the server counts today … today + 90 inclusive; the table's "before" is exclusive
      return { warranty_after: ymd(now), warranty_before: ymd(new Date(now.getTime() + 91 * 86_400_000)) };
    case "alerts": return null;
  }
}
const ACTIVE_KEYS: (keyof Filters)[] = ["type", "floor", "room", "status", "is_asset", "lifecycle", "department", "warranty_before", "warranty_after"];

export function createDashboardPage(o: {
  user: User;
  /** a device from an alert or a change: open it wherever it is */
  onOpenAsset: (assetId: string) => void;
  onShowOnFloor: (level: number, assetId: string | null) => void;
  onClose: () => void;
}): { el: HTMLElement; refresh(): Promise<void>; dispose(): void } {
  let data: Summary | null = null;
  let timer = 0;
  let disposed = false;

  const asOf = h("span", { class: "asof", "data-asof": "" }, "กำลังโหลด…");
  const monitor = h("span", { class: "mon-state", "data-monitor": "" });
  const msg = h("p", { class: "err", role: "alert", hidden: true });
  const kpis = h("div", { class: "kpis", role: "group", "aria-label": "ตัวเลขสรุป — กดเพื่อกรองตาราง" });
  const chartsEl = h("div", { class: "charts" });
  let firstCharts = true;
  const alertsEl = h("ol", { class: "recent" });
  const changesEl = h("ol", { class: "recent" });
  const refreshBtn = iconButton({ icon: "rotate", label: "รีเฟรช", onClick: () => void refresh() });
  const close = iconButton({ icon: "x", label: "ไปที่ผังชั้น", onClick: () => o.onClose() });

  const prelude = h("div", { class: "dash" },
    h("header", { class: "page-head dash-head" }, h("span", { class: "page-icon" }, icon("dashboard", { size: 20 })),
      h("h2", { id: "dashboard-title", tabindex: "-1" }, "ภาพรวม"),
      h("span", { class: "dash-meta", role: "status", "aria-live": "polite" }, asOf, monitor), h("span", { class: "sp" }), refreshBtn, close),
    msg, kpis,
    h("section", { "aria-labelledby": "charts-title" }, h("h3", { id: "charts-title", class: "sr-only" }, "กราฟ — กดส่วนของกราฟเพื่อกรองตาราง"), chartsEl),
    h("div", { class: "dash-lists" },
      h("section", { "aria-labelledby": "ra-title" }, h("h3", { id: "ra-title" }, "แจ้งเตือนล่าสุด"), alertsEl),
      h("section", { "aria-labelledby": "rc-title" }, h("h3", { id: "rc-title" }, "การเปลี่ยนแปลงล่าสุด"), changesEl)));

  const table = createAssetsPage({ user: o.user, onClose: o.onClose, onShowOnFloor: o.onShowOnFloor,
    prelude: { el: prelude, labelledBy: "dashboard-title", path: "/dashboard", onFilters: (f) => paintKpiState(f) } });

  function paintKpiState(f: Filters): void {
    const now = new Date();
    for (const b of kpis.querySelectorAll<HTMLButtonElement>("[data-kpi]")) {
      const want = kpiFilters(b.dataset["kpi"] as Kpi, now);
      const on = want !== null && !f.q && ACTIVE_KEYS.every((k) => (f[k] || "") === ((want as Record<string, string>)[k] ?? ""));
      b.setAttribute("aria-pressed", String(on));
    }
  }

  function renderKpis(s: Summary): void {
    const v: Record<Kpi, number> = { all: s.totals.assets, ok: s.totals.ok, down: s.totals.down, warn: s.totals.warn,
      alerts: s.totals.open_alerts, warranty: s.totals.warranty_90d, not_asset: s.totals.not_asset };
    kpis.replaceChildren(...KPIS.map((k) => {
      const b = h("button", { type: "button", class: "dash-kpi", "data-kpi": k.key, "data-tone": k.tone, "aria-pressed": "false" },
        h("span", { class: "kpi-i", "aria-hidden": "true" }, icon(k.icon, { size: 18 })), h("b", {}, v[k.key].toLocaleString("th-TH")), h("span", {}, k.label));
      b.classList.toggle("zero", v[k.key] === 0); // nothing to look at: step back so the non-zero cards stand out
      b.addEventListener("click", () => {
        const f = kpiFilters(k.key);
        if (f) { table.setFilters(f); document.getElementById("assets-table")?.scrollIntoView?.({ behavior: "smooth", block: "start" }); }
        else alertsEl.querySelector<HTMLElement>("button")?.focus();
      });
      return b;
    }));
    paintKpiState(table.filters());
  }

  const pick = (f: Partial<Filters>) => {
    table.setFilters(f);
    document.getElementById("assets-table")?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };
  function renderCharts(s: Summary): void {
    const t = s.totals;
    chartsEl.classList.toggle("enter", firstCharts); // animate in once, not on every 30 s refresh
    firstCharts = false;
    chartsEl.replaceChildren(
      t.assets > 0 && t.unmonitored >= t.assets ? noMonitorFig(t.assets)
        : donut({ title: "สถานะรวม", segs: statusSegs(t), center: "ชิ้น", onPick: (k) => pick({ status: k }) }),
      donut({ title: "สถานะทรัพย์สิน", center: "ชิ้น", onPick: (k) => pick({ is_asset: k }), segs: [
        { key: "true", label: IS_ASSET(true), value: s.by_is_asset.true, cls: "cat-a" },
        { key: "false", label: IS_ASSET(false), value: s.by_is_asset.false, cls: "cat-b" }] }),
      stackedBars({ title: "ตามชั้น", rows: s.by_floor.map((r) => ({ key: r.floor_id, label: r.name, segs: statusSegs(r) })),
        onPick: (floor, st) => pick({ floor, ...(st ? { status: st } : {}) }) }),
      stackedBars({ title: "ตามประเภท", sort: true, rows: s.by_type.map((r) => ({ key: r.type, label: r.name, segs: statusSegs(r) })),
        onPick: (type, st) => pick(type === "__other" ? (st ? { status: st } : {}) : { type, ...(st ? { status: st } : {}) }) }));
  }

  /** nothing is monitored yet: a grey ring would only say "no data", so say what to do instead */
  function noMonitorFig(total: number): HTMLElement {
    return h("figure", { class: "chart chart-nomon" }, h("figcaption", {}, "สถานะรวม"),
      h("div", { class: "nomon" }, h("span", { class: "nomon-i", "aria-hidden": "true" }, icon("eye", { size: 22 })),
        h("b", {}, "ยังไม่ได้ตั้ง monitor"),
        h("p", {}, `อุปกรณ์ ${total.toLocaleString("th-TH")} ชิ้นยังไม่ถูกเฝ้าดู — เปิดอุปกรณ์แล้วตั้งค่าในแท็บ “การตรวจ”`)));
  }

  function renderLists(s: Summary): void {
    alertsEl.replaceChildren(...(s.open_alerts.length ? s.open_alerts.map((a) => {
      const b = h("button", { type: "button", class: "recent-it", "data-recent-alert": a.id },
        h("i", { class: "dot " + a.severity, "aria-hidden": "true" }), h("span", {}, h("b", {}, a.title), h("small", {}, byWhen(null, a.opened_at))));
      b.addEventListener("click", () => o.onOpenAsset(a.asset_id));
      return h("li", {}, b);
    }) : [h("li", { class: "note" }, "ไม่มีแจ้งเตือนที่เปิดอยู่")]));
    changesEl.replaceChildren(...(s.recent_changes.length ? s.recent_changes.map((c) => {
      const b = h("button", { type: "button", class: "recent-it", "data-recent-change": "" },
        h("span", {}, h("b", {}, c.asset_name), h("small", {}, `${EVENT[c.kind] ?? c.kind} · ${byWhen(c.user_name, c.at)}`)));
      b.addEventListener("click", () => table.open(c.asset_id));
      return h("li", {}, b);
    }) : [h("li", { class: "note" }, "ยังไม่มีการเปลี่ยนแปลง")]));
  }

  function renderMeta(s: Summary): void {
    asOf.textContent = s.data_updated_at ? "ข้อมูล ณ " + dateTimeSec(s.data_updated_at) : "ยังไม่มีข้อมูล";
    const beat = s.monitor_heartbeat_at ? new Date(s.monitor_heartbeat_at).getTime() : null;
    const running = beat !== null && new Date(s.generated_at).getTime() - beat <= MONITOR_STALE_MS;
    monitor.className = "mon-state " + (running ? "ok" : "off");
    monitor.title = running ? "ตัวตรวจสถานะ (ping / Zabbix) ส่งผลเข้ามาตามปกติ"
      : "ตัวตรวจสถานะไม่ได้ส่งผลเข้ามา — สีบนผังและในตารางอาจไม่ใช่สถานะล่าสุด แจ้งผู้ดูแลระบบให้เปิดตัวตรวจ";
    monitor.textContent = running ? "ตัวตรวจทำงาน" : beat ? `ตัวตรวจไม่ทำงาน (ล่าสุด ${byWhen(null, s.monitor_heartbeat_at)})` : "ตัวตรวจไม่ทำงาน";
  }

  async function loadSummary(): Promise<void> {
    try {
      data = await dashboardApi.summary();
      msg.hidden = true;
      renderMeta(data);
      renderKpis(data);
      renderCharts(data);
      renderLists(data);
    } catch (e) {
      msg.textContent = e instanceof ApiError ? e.message : "โหลดภาพรวมไม่ได้";
      msg.hidden = false;
    }
  }

  function schedule(): void {
    clearTimeout(timer);
    if (!disposed) timer = window.setTimeout(() => void tick(), REFRESH_MS);
  }
  async function tick(): Promise<void> {
    if (!document.hidden) await Promise.all([loadSummary(), table.reload()]);
    schedule();
  }
  const onVisible = () => { if (!document.hidden && !disposed) void tick(); };
  document.addEventListener("visibilitychange", onVisible);

  async function refresh(): Promise<void> {
    refreshBtn.disabled = true;
    const rows = data ? table.reload() : table.refresh();
    await Promise.all([loadSummary(), rows]);
    refreshBtn.disabled = false;
    schedule();
  }

  return {
    el: table.el,
    refresh,
    dispose() {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      table.dispose();
    },
  };
}

