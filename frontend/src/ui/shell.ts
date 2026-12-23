import { createRackTour } from "./rack-tour";
import { can } from "../lib/perm";
import type { User } from "../api/auth";
import { ApiError, errText } from "../api/client";
import { floorsApi } from "../api/floors";
import { HQ_ID, sitesApi } from "../api/sites";
import { createPlacePicker, placesFrom, type PlaceSite } from "./place-picker";
import type { AssetType, Floor, FloorDetail, Placement } from "../api/types";
import { th } from "../i18n/th";
import { h } from "../lib/dom";
import { uRange } from "../lib/format";
import { mountText } from "../lib/surface";
import { parseRoute, routeFor } from "../lib/route";
import { toggleTheme } from "../lib/theme";
import { chunkLoaded, reloadForNewRelease } from "../lib/stale-chunk";
import { planApi } from "../plan2d/commands";
import { PlanView } from "../plan2d/plan-view";
import { FloorScene } from "../scene/floor-scene";
import { type StatusView, monitorApi, windowsApi } from "../api/monitor";
import { sceneStatus } from "../lib/status";
import { createAlertsPanel } from "./alerts-panel";
import { createAssetList } from "./asset-list";
import { isTyping } from "../scene/camera";
import { createCameraHelp } from "./camera-help";
import { brand } from "./brand";
import { createDrawer } from "./drawer";
import { type IconName, icon, iconButton } from "./kit";
import { type FloatingPanel, floatingPanel, isTopPanel, resetPanels } from "./kit/floating-panel";
import { createPlanTools } from "./plan-tools";
import { createDecorTools } from "./decor-tools";
import { createDeviceTools } from "./device-tools";
import { createGlobalSearch } from "./global-search";
import { floorLabel, keepFitted } from "./header-fit";
import type { NavTarget } from "./nav-targets";
import { createFloorOverview } from "./floor-overview";
import { createFloorInfo, type FloorInfoLink } from "./floor-info";
import { assetsApi } from "../api/assets";
import { adminDbApi } from "../api/admin-db";
import type { Alert, MonitorHealth } from "../api/monitor";
import { searchApi } from "../api/search";
import { type Online, type PresenceView, presenceApi } from "../api/presence";
import { createPresenceMenu } from "./presence";
import { userMenu } from "./topnav";
import { createBottomBar } from "./bottom-bar";
import { createSideRail } from "./side-rail";
import { NAV_ITEMS, type NavItem } from "./nav-items";
import { openAccountSecurity } from "./account-security";

type ViewMode = "3d" | "2d";
const VIEW_KEY = "itops.view";
function savedView(): ViewMode {
  try { return localStorage.getItem(VIEW_KEY) === "2d" ? "2d" : "3d"; } catch { return "3d"; }
}

export function shellView(user: User, onLogout: () => void): HTMLElement {
  let detail: FloorDetail | null = null;
  const types = new Map<string, AssetType>();
  let scene: FloorScene | null = null;
  let selected: string | null = null;
  let editMode = false;
  let viewMode: ViewMode = savedView();
  let plan: PlanView | null = null;
  let floors: Floor[] = [];
  const buildingOf = new Map<string, string>(); // floor id → building name
  const canEdit = can(user, "asset.edit"); // drawer actions, palette
  const canMove = can(user, "placement.move"); // 3D arrange mode
  const canPlan = can(user, "floorplan.edit"); // 2D floor-plan editor

  // ---- header
  const themeBtn = iconButton({ icon: "sun", label: th.shell.theme });
  const setIcon = () => themeBtn.replaceChildren(icon(document.documentElement.dataset.theme === "light" ? "moon" : "sun", { size: 18 }));
  setIcon();
  themeBtn.addEventListener("click", () => {
    const r = themeBtn.getBoundingClientRect();
    toggleTheme({ x: r.left + r.width / 2, y: r.top + r.height / 2 }, (t) => { setIcon(); scene?.setTheme(t); });
  });
  const floorName = h("h1", { class: "kpi", id: "floor-name" }, "กำลังโหลด…"); // the page heading: which floor this is
  const floorNav = h("nav", { class: "floors", "aria-label": "เลือกชั้น" }); // §37 NV.2: a strip inside the scene, this building's floors
  let places: PlaceSite[] = [];
  const picker = createPlacePicker({ onPick: (f) => { showPage(null, false); void openFloor(f, null, true); } });
  let headerFit: { fit(): void; dispose(): void } | null = null; // set once the header exists (Q21)
  const addFloorBtn = can(user, "floor.manage") ? iconButton({ icon: "plus", label: "เพิ่มชั้น", id: "add-floor" }) : null;
  addFloorBtn?.addEventListener("click", () => openFloorForm());

  const mainEl = h("main", { class: "main" });
  const sbBtn = iconButton({ icon: "panel-left", label: th.shell.sidebar });
  sbBtn.setAttribute("aria-expanded", "true");
  sbBtn.setAttribute("aria-controls", "sb");
  sbBtn.addEventListener("click", () => {
    const hidden = mainEl.classList.toggle("nosb");
    sbBtn.setAttribute("aria-expanded", String(!hidden));
  });
  const panelsBtn = iconButton({ icon: "window", label: "จัดหน้าต่างใหม่", id: "panels-reset" });
  panelsBtn.addEventListener("click", () => resetPanels());
  const logout = iconButton({ icon: "log-out", label: th.shell.logout, id: "logout" });
  const securityBtn = iconButton({ icon: "shield", label: "ความปลอดภัย", id: "account-security", onClick: () => openAccountSecurity() });
  logout.addEventListener("click", onLogout);

  // ---- pages over the main area, each with its own address: /users (P6.2), /import (DI.3)
  type PageName = "users" | "import" | "dashboard" | "assets" | "reports" | "history" | "database" | "sites" | "audit";
  type PageView = { el: HTMLElement; refresh?: () => Promise<void>; dispose?: () => void; setPresence?: (l: Online[]) => void; route?: (path: string) => void };
  // UX.24: X on a full page goes back to where the user came from. Only entries the app pushed carry { itops: 1 }, so
  // a page opened by a link, a reload or the browser's Back never steps out of the app: it falls back to the floor.
  const closePage = (): void => { if ((history.state as { itops?: number } | null)?.itops) history.back(); else showPage(null, true); };
  const PAGES: Record<PageName, { allowed: boolean; make: () => Promise<PageView> }> = {
    dashboard: { allowed: can(user, "view"), make: async () => (await import("../pages/dashboard")).createDashboardPage({ user, onClose: closePage,
      onShowOnFloor: (level, asset) => goFloor(level, asset),
      onOpenAsset: (id) => { showPage(null, false); void openAsset(id); } }) },
    // q-assets-page: the register on its own, without the dashboard's cards and charts
    assets: { allowed: can(user, "view"), make: async () => (await import("../pages/assets")).createAssetsPage({ user, onClose: closePage,
      onShowOnFloor: (level, asset) => goFloor(level, asset) }) },
    reports: { allowed: can(user, "report.export"), make: async () => (await import("../pages/reports")).createReportsPage({ user, onClose: closePage }) },
    sites: { allowed: can(user, "view"), make: async () => {  // /sites and /sites/<code>
      const m = await import("../pages/sites");
      const p = m.createSitesPage({ user, onClose: closePage, onShowOnFloor: (level, asset) => goFloor(level, asset) });
      return { el: p.el, refresh: p.refresh, dispose: p.dispose, route: (path) => p.show(m.siteCodeAt(path)) };
    } },
    history: { allowed: can(user, "view"), make: async () => (await import("../pages/history")).createHistoryPage({ user, onClose: closePage }) },
    audit: { allowed: can(user, "audit.view"), make: async () => (await import("../pages/audit")).createAuditPage({ onClose: closePage }) },
    database: { allowed: can(user, "db.admin"), make: async () => (await import("../pages/database")).createDatabasePage({ onClose: closePage }) },
    users: { allowed: can(user, "user.manage"), make: async () => (await import("../pages/users")).createUsersPage({ me: user, onClose: closePage }) },
    import: { allowed: can(user, "data.import"), make: async () => (await import("../pages/import")).createImportPage({ onClose: closePage }) },
  };
  const PATH: Partial<Record<PageName, string>> = {}; // a page whose address is not /<name>
  let rail: ReturnType<typeof createSideRail> | null = null; // §37: set once the shell is laid out
  let bbar: ReturnType<typeof createBottomBar> | null = null; // the phone's menu (NV.3)
  const syncRail = () => { rail?.setCurrent(location.pathname, location.hash); bbar?.setCurrent(location.pathname, location.hash); };
  let openPage: { name: PageName; el: HTMLElement; dispose?: () => void; setPresence?: (l: Online[]) => void; route?: (path: string) => void } | null = null;
  const pageAt = (path: string): PageName | null =>
    path === "/users" ? "users" : path === "/import" ? "import" : path === "/reports" ? "reports" : path === "/history" ? "history" : path === "/audit" ? "audit" : path === "/database" ? "database"
      : path === "/dashboard" ? "dashboard" : path === "/assets" ? "assets"
      : path === "/sites" || path.startsWith("/sites/") ? "sites" : null;
  function goFloor(level: number, asset: string | null): void {
    showPage(null, false);
    const f = floors.find((x) => x.level === level);
    if (f) void openFloor(f, asset, true);
  }
  let pageSeq = 0;
  let pageReady: Promise<void> = Promise.resolve();
  function showPage(name: PageName | null, push: boolean): void {
    if (openPage && openPage.name !== name) {
      openPage.el.remove();
      openPage.dispose?.();
      openPage = null;
    }
    const seq = ++pageSeq; // FE.1: pages load on first open; one still loading when another view opens is dropped
    if (name && PAGES[name].allowed) {
      const at = PATH[name] ?? "/" + name;
      if (push && location.pathname !== at) history.pushState({ itops: 1 }, "", at);
      const opened = (o: NonNullable<typeof openPage>) => {
        o.route?.(location.pathname); // a page with addresses of its own (/software/<id>)
        o.el.querySelector<HTMLElement>("h2")?.focus();
      };
      if (openPage) opened(openPage);
      else pageReady = PAGES[name].make().then((p) => {
        chunkLoaded();
        if (seq !== pageSeq) { p.dispose?.(); return; }
        mainEl.append(p.el);
        void p.refresh?.();
        p.setPresence?.(online);
        openPage = { name, el: p.el, ...(p.dispose ? { dispose: p.dispose } : {}), ...(p.setPresence ? { setPresence: p.setPresence } : {}),
          ...(p.route ? { route: p.route } : {}) };
        beat();
        opened(openPage);
      }, () => { if (seq === pageSeq && !reloadForNewRelease()) say("โหลดหน้านี้ไม่สำเร็จ — ลองรีเฟรชหน้าเว็บ"); });
      syncRail();
      return;
    }
    pageAhead = false;
    buildViews();
    if (push && detail) history.pushState({ itops: 1 }, "", routeFor(detail.floor.level, selected));
    syncRail();
    beat();
  }

  // ---- sidebar panels
  const list = createAssetList({ onSelect: (id) => select(id, true) });
  const rackList = h("div", { class: "rack-list" });
  const alertsPanel = createAlertsPanel({ canAck: can(user, "alert.ack"), canConfig: can(user, "monitoring.config"),
    canNotify: can(user, "notify.manage"), onOpen: (id) => void openAsset(id), onChanged: () => pollNow() });
  // "ภาพรวม" and "ข้อมูล": the open floor at a glance, and about it with shortcuts (each only what the role may use)
  const overview = createFloorOverview({
    types: () => types,
    onSelect: (id) => select(id, true),
    onAlerts: () => selectTab(th.tabs.findIndex((t) => t.id === "alerts")),
    ...(PAGES.dashboard.allowed ? { onDashboard: () => showPage("dashboard", true) } : {}),
  });
  const pageLinks: [PageName, string, IconName, string][] = [["reports", "รายงาน", "download", "ส่งออก Excel / CSV"],
    ["import", "นำเข้าข้อมูล", "upload", "เพิ่มอุปกรณ์จากไฟล์"], ["history", "ประวัติ", "history", "ดูและย้อนการแก้ไข"],
    ["database", "ฐานข้อมูล", "database", "ตรวจระบบและ backup"]];
  const floorInfo = createFloorInfo({
    building: () => (detail ? buildingOf.get(detail.floor.id) ?? null : null),
    waiting: async (d) => (await assetsApi.list(`placed=false&floor=${encodeURIComponent(d.floor.id)}&page_size=1`)).total,
    ...(canMove ? { onWaiting: () => { if (!editMode) setEdit(true); deviceTools?.setOpen(true, true); } } : {}),
    links: pageLinks.filter(([name]) => PAGES[name].allowed)
      .map(([name, label, ic, desc]): FloorInfoLink => ({ id: name, label, icon: ic, desc, onClick: () => showPage(name, true) })),
    ...(can(user, "db.admin") ? { lastBackup: async () => (await adminDbApi.backups()).items[0]?.created_at ?? null } : {}),
    version: async () => (await fetch("/api/v1/health", { credentials: "same-origin" })).json() as Promise<{ version: string; git_sha: string }>,
  });
  let lastPoll: { statuses: StatusView[]; open: Alert[]; monitor: MonitorHealth | null; at: Date; floorId: string } | null = null;
  function paintOverview(): void {
    if (!detail) return;
    const p = lastPoll?.floorId === detail.floor.id ? lastPoll : null;
    overview.update(detail, p?.statuses ?? [], p?.open ?? [], p?.monitor ?? null, p?.at ?? new Date());
  }
  const panelBody: Record<string, Node> = { assets: list.el, racks: rackList, alerts: alertsPanel.el, dashboard: overview.el, data: floorInfo.el };

  const items = th.tabs.map((t) => ({
    tab: h("button", { role: "tab", id: "tab-" + t.id, "aria-controls": "panel-" + t.id },
      icon(t.icon, { size: 18 }), h("span", {}, t.label)),
    panel: h("section", { role: "tabpanel", id: "panel-" + t.id, "aria-labelledby": "tab-" + t.id, class: "panel" },
      panelBody[t.id] ?? h("p", { class: "note" }, th.comingSoon)),
  }));
  const selectTab = (i: number, focus = false) => items.forEach(({ tab, panel }, j) => {
    tab.setAttribute("aria-selected", String(i === j));
    tab.tabIndex = i === j ? 0 : -1;
    panel.hidden = i !== j;
    if (focus && i === j) tab.focus({ preventScroll: true });
  });
  items.forEach(({ tab }, i) => {
    tab.addEventListener("click", () => {
      selectTab(i);
      if (th.tabs[i]?.id === "data" && detail) void floorInfo.update(detail); // counts may have changed since
    });
    tab.addEventListener("keydown", (e) => {
      const k = (e as KeyboardEvent).key;
      if (k === "ArrowRight" || k === "ArrowLeft") selectTab((i + (k === "ArrowRight" ? 1 : -1) + items.length) % items.length, true);
    });
  });
  selectTab(th.tabs.findIndex((t) => t.id === "assets"));
  const alertsTab = items[th.tabs.findIndex((t) => t.id === "alerts")]?.tab;
  const badge = h("span", { class: "nbadge", hidden: true, "aria-hidden": "true" });
  alertsTab?.append(badge);
  // §37 NV.4: the bell on every page - open alerts, and a click shows them on the floor's alerts tab
  const bellN = h("span", { class: "nbadge", hidden: true, "aria-hidden": "true" });
  const bell = iconButton({ icon: "bell", label: "แจ้งเตือน", id: "bell-btn",
    onClick: () => {
      showPage(null, true);
      mainEl.classList.remove("nosb"); // a hidden sidebar (or one below the fold on a narrow window) is why the click seemed dead
      sbBtn.setAttribute("aria-expanded", "true");
      selectTab(th.tabs.findIndex((t) => t.id === "alerts"), true);
      document.getElementById("sb")?.scrollIntoView?.({ block: "nearest" });
    } });
  bell.classList.add("bell");
  bell.append(bellN);

  // ---- monitoring status on the plan + alerts (Task 14): one poll every 30 s while the tab is visible
  const POLL_MS = 30_000;
  let statusMap = new Map<string, StatusView>();
  let pollTimer = 0;
  function paintStatus(): void {
    if (!detail) return;
    for (const pa of detail.assets) scene?.setStatus(pa.asset.id, sceneStatus(statusMap.get(pa.asset.id)?.status));
    const names = new Map([...statusMap].map(([k, v]) => [k, v.status]));
    list.setStatuses(names);
    plan?.setStatuses(names);
    drawer.setStatus(selected ? statusMap.get(selected) ?? null : null);
  }
  function paintBadge(): void {
    const n = alertsPanel.openCount();
    badge.textContent = bellN.textContent = n > 99 ? "99+" : String(n);
    badge.hidden = bellN.hidden = n === 0;
    alertsTab?.setAttribute("aria-label", n ? `แจ้งเตือน (เปิดอยู่ ${n})` : "แจ้งเตือน");
    bell.setAttribute("aria-label", n ? `แจ้งเตือน (เปิดอยู่ ${n})` : "แจ้งเตือน");
    bbar?.setAlerts(n); // a phone hides the header's bell: it is the first row of "more"
  }
  async function pollNow(): Promise<void> {
    clearTimeout(pollTimer);
    if (detail && !document.hidden) {
      const floorId = detail.floor.id;
      try {
        const [st, open, ack, wins] = await Promise.all([monitorApi.statuses(floorId), monitorApi.alerts("open"),
          monitorApi.alerts("ack"), windowsApi.active().catch(() => [])]);
        if (detail?.floor.id === floorId) {
          statusMap = new Map(st.assets.map((v) => [v.asset_id, v]));
          paintStatus();
          lastPoll = { statuses: st.assets, open, monitor: st.monitor, at: new Date(), floorId };
          paintOverview();
        }
        alertsPanel.set([...open, ...ack], st.monitor.alive);
        if (detail) alertsPanel.setFloor({ id: detail.floor.id, name: detail.floor.name }, wins);
        paintBadge();
      } catch { /* try again next round */ }
    }
    if (root.isConnected) pollTimer = window.setTimeout(() => void pollNow(), POLL_MS);
  }
  const onVisible = () => { if (!document.hidden) { void pollNow(); beat(); } };

  // ---- presence: tell the server where this tab is — every 60 s while visible, and right after
  // a page or floor change. The answer is the list of people online, for the header and the floor cards.
  const BEAT_MS = 60_000;
  let online: Online[] = [];
  let beatTimer = 0;
  let beatSoon = 0;
  const presence = createPresenceMenu({ meId: user.id, onOpenFloor: (id) => {
    const f = floors.find((x) => x.id === id);
    if (f) goFloor(f.level, null);
  } });
  function beat(): void { // a burst (route + page while loading) becomes one report
    clearTimeout(beatSoon);
    beatSoon = window.setTimeout(() => void sendBeat(), 250);
  }
  async function sendBeat(): Promise<void> {
    clearTimeout(beatTimer);
    if (!document.hidden) {
      const as: Partial<Record<PageName, PresenceView>> = { assets: "dashboard", audit: "history" };
      const view: PresenceView = openPage ? (as[openPage.name] ?? openPage.name as PresenceView) : "floor";
      try {
        online = await presenceApi.report(view, view === "floor" ? detail?.floor.id ?? null : null);
        presence.set(online);
        openPage?.setPresence?.(online);
      } catch { /* try again next round */ }
    }
    if (root.isConnected) beatTimer = window.setTimeout(() => void sendBeat(), BEAT_MS);
  }
  document.addEventListener("visibilitychange", onVisible);
  // search across floors (Task 16): a hit opens its floor with the device in view; pages and modules too (Q17)
  const nav = navTargets();
  const search = createGlobalSearch({
    find: (q) => searchApi.find(q),
    onPick: (hit) => {
      showPage(null, false);
      if (hit.placed) void openAsset(hit.id);
      else say(`${hit.name} ยังไม่ได้วางบนผัง${hit.start_floor ? ` (รอวางชั้น ${hit.start_floor})` : ""} — วางได้จากหน้าต่าง "อุปกรณ์" ในโหมดจัดวาง`);
    },
    targets: () => [...nav.list, ...floors.map((f): NavTarget => ({ id: `floor:${f.level}`, label: f.name || `ชั้น ${f.level}`,
      hint: "ผังชั้น 3D / 2D", icon: "layers", words: [`ชั้น ${f.level}`, `floor ${f.level}`, `f${f.level}`] }))],
    onGo: (t) => {
      if (t.id.startsWith("floor:")) { goFloor(Number(t.id.slice(6)), null); return; }
      nav.go(t.id);
    },
  });

  /** Q17: the pages this user may open, and the sections inside them worth jumping to */
  function navTargets(): { list: NavTarget[]; go(id: string): void } {
    type Dest = NavTarget & { page?: PageName; section?: string; hash?: string; run?: () => void };
    const d = (page: PageName | null, t: Omit<NavTarget, "id"> & { id?: string; section?: string; hash?: string; run?: () => void }): Dest =>
      ({ ...t, id: t.id ?? page ?? t.label, ...(page ? { page } : {}) });
    const all: (Dest | false)[] = [
      PAGES.dashboard.allowed && d("dashboard", { label: "ภาพรวม", hint: "แดชบอร์ด · สถานะและตารางอุปกรณ์ทั้งหมด", icon: "dashboard",
        words: ["dashboard", "สถานะ"] }),
      PAGES.assets.allowed && d("assets", { label: "ทะเบียนทรัพย์สิน", hint: "ตารางอุปกรณ์ทั้งหมด · ค้นหา · ตัวกรอง · ส่งออก", icon: "table",
        words: ["assets", "อุปกรณ์ทั้งหมด", "ตาราง", "register"] }),
      PAGES.history.allowed && d("history", { label: "ประวัติการเปลี่ยนแปลง", hint: "ดูภาพรวม", icon: "history", words: ["history", "audit", "log", "แก้ไข"] }),
      PAGES.reports.allowed && d("reports", { label: "รายงาน", hint: "ข้อมูล · Excel / CSV / PDF", icon: "download", words: ["report", "excel", "csv", "pdf", "ส่งออก", "export"] }),
      PAGES.reports.allowed && d("reports", { id: "reports#full", label: "ฐานข้อมูลทั้งหมด (Excel)", hint: "รายงาน · ทุกตารางในไฟล์เดียว", icon: "database",
        words: ["export", "ทุกตาราง", "ส่งออก", "excel", "all"], hash: "#export", section: "[data-report=full]" }),
      PAGES.sites.allowed && d("sites", { label: "ไซต์งาน", hint: "ทรัพย์สิน · สาขา โกดัง ไซต์งาน", icon: "map",
        words: ["site", "sites", "ไซต์", "สาขา", "โกดัง", "branch", "จังหวัด"] }),
      PAGES.import.allowed && d("import", { label: "นำเข้าข้อมูล", hint: "ข้อมูล · Excel / CSV", icon: "upload", words: ["import", "upload", "excel", "นำเข้า"] }),
      PAGES.users.allowed && d("users", { label: "ผู้ใช้และสิทธิ์", hint: "ผู้ดูแลระบบ", icon: "users", words: ["users", "บัญชี", "role", "สิทธิ์", "ผู้ใช้งาน"] }),
      PAGES.database.allowed && d("database", { label: "ฐานข้อมูล: สำรอง / กู้คืน", hint: "ผู้ดูแลระบบ", icon: "database",
        words: ["database", "db", "backup", "restore", "สำรอง", "กู้คืน"] }),
      d(null, { id: "account#security", label: "ความปลอดภัยบัญชี", hint: "บัญชีของฉัน · รหัสผ่าน / 2FA", icon: "shield",
        words: ["2fa", "mfa", "password", "รหัสผ่าน", "authenticator", "security"], run: () => openAccountSecurity() }),
    ];
    const list = all.filter((x): x is Dest => !!x);
    function go(id: string): void {
      const t = list.find((x) => x.id === id);
      if (!t) return;
      if (t.run) { t.run(); return; }
      if (!t.page) return;
      if (t.hash) {
        if (openPage?.name === t.page) showPage(null, false); // the page reads its tab from the address when it opens
        history.pushState({ itops: 1 }, "", `${PATH[t.page] ?? "/" + t.page}${t.hash}`);
        showPage(t.page, false);
        if (t.section) jumpTo(t.section); // e.g. the MA tab's heading (Q19)
        return;
      }
      showPage(t.page, true);
      if (t.section) jumpTo(t.section);
    }
    return { list: list.map(({ id, label, hint, icon: ic, words }) => ({ id, label, hint, icon: ic, words })), go };
  }

  /** scroll a page's section into view, focus its heading and flash it once */
  function jumpTo(selector: string): void {
    void pageReady.then(() => requestAnimationFrame(() => {
      const target = openPage?.el.querySelector<HTMLElement>(selector);
      if (!target) return;
      const box = target.closest<HTMLElement>("section, article") ?? target;
      box.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      const heading = box.querySelector<HTMLElement>("h3") ?? target;
      if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
      heading.focus({ preventScroll: true });
      box.classList.remove("nav-flash");
      void box.offsetWidth;
      box.classList.add("nav-flash");
      box.addEventListener("animationend", () => box.classList.remove("nav-flash"), { once: true });
    }));
  }

  /** from an alert or a search hit: the device may be on another floor */
  async function openAsset(id: string): Promise<void> {
    if (detail?.assets.some((x) => x.asset.id === id)) select(id, true);
    else if (!(await followAsset(id))) say("อุปกรณ์นี้ยังไม่ได้วางบนผัง");
  }

  // ---- stage: 3D host, toolbar, drawer
  const sceneHost = h("div", { class: "scene" });
  const planHost = h("div", { class: "plan-host" });
  const status = h("p", { class: "stage-msg", role: "status" });
  const toast = h("div", { class: "toast", role: "status", "aria-live": "polite" });
  let toastTimer = 0;
  const say = (text: string) => {
    toast.textContent = text;
    toast.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove("on"), 2600);
  };
  const placementOf = (id: string): Placement | undefined => detail?.assets.find((x) => x.asset.id === id)?.placement;

  const drawer = createDrawer({
    canEdit,
    canConfig: can(user, "monitoring.config"),
    canRevert: can(user, "revision.revert"),
    onMonitorChanged: () => void pollNow(),
    me: { id: user.id, canComment: can(user, "comment.write"), canModerate: can(user, "comment.moderate") },
    types,
    onClose: () => select(null, false),
    onSaved: () => void reload(),
    onSelect: (id) => select(id, true),
    placementOf,
    onChanged: () => reload(),
    onDeleted: () => { select(null, false); say("ลบอุปกรณ์แล้ว"); },
    otherFloors: () => floors.filter((f) => f.id !== detail?.floor.id),
    onMoveFloor: (id, floorId) => moveToFloor(id, floorId),
    onPeers: (ids) => {
      // a far end in a rack lights its rack: the device itself is not on the plan
      const marks = [...new Set(ids.flatMap((id) => [id, placementOf(id)?.container_id ?? null]).filter((x): x is string => !!x))];
      scene?.setMarked(marks);
      plan?.setMarked(marks);
    },
  });
  const btn = (label: string, fn: () => void, attrs: Record<string, string> = {}, ic?: IconName, iconOnly = false) => {
    const b = h("button", { type: "button", ...attrs }, ic ? icon(ic) : null, iconOnly ? null : h("span", { class: "lbl" }, label));
    b.setAttribute("aria-label", label); // phones hide the text; the name must stay
    if (iconOnly) b.title = label;
    b.addEventListener("click", fn);
    return b;
  };
  // remembered per browser, like the shadows
  const LABELS_KEY = "itops.labels";
  const labelsOn = (() => { try { return localStorage.getItem(LABELS_KEY) !== "off"; } catch { return true; } })();
  const labelsBtn = btn("ป้ายชื่อ", () => {
    const on = labelsBtn.getAttribute("aria-pressed") !== "true";
    labelsBtn.setAttribute("aria-pressed", String(on));
    scene?.setLabels(on);
    plan?.setLabels(on);
    try { localStorage.setItem(LABELS_KEY, on ? "on" : "off"); } catch { /* private mode */ }
  }, { class: "tg", id: "labels", "aria-pressed": String(labelsOn) }, "tag");
  const editLabel = h("span", { class: "lbl" }, "โหมดจัดวาง");
  const editBtn = canMove || canPlan ? h("button", { type: "button", class: "tg edit", id: "edit-mode", "aria-pressed": "false", "aria-label": "โหมดจัดวาง" }, icon("pencil"), editLabel) : null;
  editBtn?.addEventListener("click", () => setEdit(!editMode));
  const btn3d = btn("3D", () => setView("3d"), { class: "tg", id: "view-3d", "aria-pressed": "false", title: "มุมมอง 3 มิติ" }, "box");
  const btn2d = btn("2D", () => setView("2d"), { class: "tg", id: "view-2d", "aria-pressed": "false", title: "ผัง 2 มิติ (วาด/แก้ห้อง ผนัง ประตู โต๊ะ)" }, "map");
  const topBtn = btn("มองจากด้านบน", () => scene?.view("top"), {}, "layers", true);
  const camHelp = createCameraHelp();
  const SHADOW_KEY = "itops.shadows";
  const shadowsOn = (() => { try { return localStorage.getItem(SHADOW_KEY) !== "off"; } catch { return true; } })();
  const shadowBtn = btn("เงา", () => {
    const on = shadowBtn.getAttribute("aria-pressed") !== "true";
    shadowBtn.setAttribute("aria-pressed", String(on));
    scene?.setShadows(on);
    try { localStorage.setItem(SHADOW_KEY, on ? "on" : "off"); } catch { /* private mode */ }
  }, { class: "tg", id: "shadows", "aria-pressed": String(shadowsOn), title: "เงา (ปิดเพื่อให้ลื่นขึ้นบนเครื่องช้า)" }, "lamp", true);
  const hideDecorBtn = btn("ซ่อนของแต่ง", () => {
    const hide = hideDecorBtn.getAttribute("aria-pressed") !== "true";
    hideDecorBtn.setAttribute("aria-pressed", String(hide));
    scene?.setDecorVisible(!hide);
    plan?.setDecorVisible(!hide);
  }, { class: "tg", id: "hide-decor", "aria-pressed": "false", title: "ซ่อนของแต่ง (ดูเฉพาะอุปกรณ์)" }, "leaf", true);
  // go to a rack / the tour / cold air: shown on floors that have them, 3D only
  const tour = createRackTour({ goRack: (id) => void scene?.focusRack(id), overview: () => scene?.view("all") });
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const effectsBtn = btn("เอฟเฟกต์", () => {
    const on = effectsBtn.getAttribute("aria-pressed") !== "true";
    effectsBtn.setAttribute("aria-pressed", String(on));
    scene?.setEffects(on);
  }, { class: "tg", id: "effects", "aria-pressed": String(!reduceMotion),
    title: reduceMotion ? "ปิดอยู่เพราะตั้งค่าลดการเคลื่อนไหว" : "ลมเย็นจากแอร์" }, "wind", true);
  effectsBtn.hidden = true;
  effectsBtn.disabled = reduceMotion;
  const toolbar = h("div", { class: "bar", role: "toolbar", "aria-label": "มุมมอง" },
    h("div", { class: "g seg" }, btn3d, btn2d),
    h("div", { class: "g" }, btn("รีเซ็ตมุมมอง (F)", () => (viewMode === "2d" ? plan?.fit() : scene?.view("all")), { id: "view-reset" }, "maximize", true), topBtn,
      btn("ซูมเข้า", () => (viewMode === "2d" ? plan?.zoom(-1) : scene?.zoom(-1)), {}, "plus", true),
      btn("ซูมออก", () => (viewMode === "2d" ? plan?.zoom(1) : scene?.zoom(1)), {}, "minus", true)),
    h("div", { class: "g" }, labelsBtn, hideDecorBtn, shadowBtn, effectsBtn, editBtn, camHelp.button),
    tour.el);

  // ---- edit dock: title, help line, the panels' buttons (devices, decor) and done; the 2D plan tools below
  const doneBtn = btn("เสร็จสิ้น", () => setEdit(false), { class: "k-btn", "data-variant": "primary", "data-size": "sm" }, "check");
  const dockTitle = h("b", {}, "โหมดจัดวาง");
  const dockNote = h("span", { class: "note" });
  const planTools = createPlanTools({
    api: planApi,
    view: () => plan,
    detail: () => detail,
    reload: () => reload(),
    say: (m) => say(m),
    moveAsset: (id, x, y) => void deviceTools?.moveTo(id, x, y),
    pickAsset: (id) => select(id, false),
  });
  const dockTools = h("span", { class: "tools" }, doneBtn);
  const dock = h("div", { class: "dock", role: "region", "aria-label": "เครื่องมือจัดวาง" },
    h("div", { class: "dh" }, dockTitle, dockNote, dockTools),
    planTools.el);


  const tray = h("div", { class: "fp-tray", role: "group", "aria-label": "หน้าต่างที่ย่อไว้" });
  const stage = h("div", { class: "stage", id: "stage", tabindex: "-1", "aria-label": "ผังชั้น" }, sceneHost, planHost, toolbar, camHelp.panel, status, floorNav, drawer.el, dock, tray, toast);
  // q-floors-phone: on a phone the floor buttons join the tool bar, one row over the scene instead of a second strip
  const placeFloors = (): void => {
    const phone = matchMedia("(max-width: 600px)").matches;
    if (phone && floorNav.parentElement !== toolbar) toolbar.prepend(floorNav);
    else if (!phone && floorNav.parentElement !== stage) stage.insertBefore(floorNav, drawer.el);
  };
  addEventListener("resize", placeFloors); // shortcut: never removed, fine while one shell lives per page load
  placeFloors();

  // ---- floating panels: drawer (incl. the rack view), arrange dock, camera help
  const drawerPanel = floatingPanel({ id: "drawer", el: drawer.el, label: "รายละเอียดอุปกรณ์", icon: "info", handle: ".dh",
    container: stage, tray, isOpen: () => drawer.el.classList.contains("on"), min: { w: 320, h: 240 }, max: { w: 720, h: 2000 } });
  drawer.setChrome({ header: [drawerPanel.minButton], frame: [drawerPanel.grip] });
  const dockPanel = floatingPanel({ id: "dock", el: dock, label: "เครื่องมือจัดวาง", icon: "pencil", handle: ".dh",
    container: stage, tray, isOpen: () => dock.classList.contains("on"), escapable: false, min: { w: 360, h: 140 }, max: { w: 1100, h: 2000 } });
  dockTools.prepend(dockPanel.minButton);
  const helpPanel = floatingPanel({ id: "camera-help", el: camHelp.panel, label: "วิธีควบคุมมุมมอง 3 มิติ", icon: "help",
    handle: "header", container: stage, tray, isOpen: () => !camHelp.panel.hidden, min: { w: 280, h: 160 }, max: { w: 640, h: 2000 } });
  camHelp.panel.querySelector(".tools")?.prepend(helpPanel.minButton);
  // the decor catalog: for whoever may edit the floor plan
  const decorTools = canPlan ? createDecorTools({ stage, tray, sceneHost, planHost, planTools, scene: () => scene, plan: () => plan,
    detail: () => detail, view: () => viewMode, editing: () => editMode }) : null;
  if (decorTools) { stage.insertBefore(decorTools.el, tray); doneBtn.before(decorTools.button); }
  // IT devices the same way (P6.15): waiting devices and new ones by type, ghost, keys, one undo history
  const deviceTools = canMove ? createDeviceTools({ stage, tray, sceneHost, planHost, scene: () => scene, plan: () => plan,
    detail: () => detail, types, history: planTools.history, editing: () => editMode, selected: () => selected,
    select: (id) => select(id, false), say, reload: () => reload(), undo: () => planTools.undo(), redo: () => planTools.redo(),
    canAdd: canEdit }) : null;
  if (deviceTools) { stage.insertBefore(deviceTools.el, tray); dockTools.insertBefore(deviceTools.button, decorTools?.button ?? doneBtn); }
  const floating: FloatingPanel[] = [drawerPanel, dockPanel, helpPanel, ...(decorTools ? [decorTools.panel] : []),
    ...(deviceTools ? [deviceTools.panel] : [])];

  mainEl.append(
    h("aside", { id: "sb", "aria-label": "แถบด้านข้าง" },
      h("div", { class: "sbin" }, h("nav", { class: "nav", role: "tablist", "aria-label": "หมวดข้อมูล" }, ...items.map((x) => x.tab)),
        ...items.map((x) => x.panel))),
    stage);

  // ---- behaviour
  function locationOf(id: string): string {
    if (!detail) return "";
    const pa = detail.assets.find((x) => x.asset.id === id);
    if (!pa) return "";
    const p = pa.placement;
    const parts = [detail.floor.name];
    if ((p.mode === "rack_u" || p.mode === "container") && p.container_id) {
      const c = detail.assets.find((x) => x.asset.id === p.container_id);
      parts.push(c?.asset.name ?? "ในตู้");
      if (p.mode === "rack_u" && p.u_start && p.u_height) parts.push(uRange(p.u_start, p.u_start + p.u_height - 1));
    } else {
      parts.push(p.room_name ?? (detail.rooms.find((r) => r.id === p.room_id)?.name ?? "พื้นที่ส่วนกลาง"));
      if (p.mount) parts.push(mountText(p.mount, detail.fixtures, p.x_m ?? -1, p.y_m ?? -1));
    }
    return parts.join(" · ");
  }

  function select(id: string | null, focus: boolean): void {
    selected = id;
    if (detail) setUrl(detail.floor.level, id, false);
    list.setSelected(id);
    scene?.select(id, focus);
    if (id || plan?.selection?.type === "asset") plan?.select(id ? { type: "asset", id } : null);
    if (id) {
      drawerPanel.restore();
      void drawer.show(id, locationOf(id)).then(() => { if (selected === id) drawer.setStatus(statusMap.get(id) ?? null); });
    }
    else drawer.hide();
  }

  function setEdit(on: boolean): void {
    editMode = on;
    const two = viewMode === "2d";
    editBtn?.setAttribute("aria-pressed", String(on));
    dock.classList.toggle("on", on);
    dock.classList.toggle("plan", two);
    stage.classList.toggle("editing", on);
    stage.classList.toggle("edit2d", on && two);
    planTools.el.hidden = !two;
    dockTitle.textContent = two ? "แก้ผัง 2D" : "โหมดจัดวาง";
    dockNote.textContent = two
      ? "วาดห้อง ผนัง ประตู โต๊ะ บนแบบแปลน · บันทึกทันที · Ctrl+Z เลิกทำ"
      : "ลากอุปกรณ์/ตู้เพื่อย้าย · วางหรือเพิ่มจากหน้าต่าง \"อุปกรณ์\" · เลือกแล้ว R หมุน · Delete เอาออกจากผัง · Ctrl+D ทำซ้ำ · Ctrl+Z เลิกทำ";
    scene?.setEditMode(on && !two);
    plan?.setEditMode(on && two);
    if (on && two) planTools.setTool("select");
    drawer.setEditMode(on);
    decorTools?.editChanged(on);
    deviceTools?.editChanged(on, !two);
    say(on ? (two ? "เปิดโหมดแก้ผังแล้ว" : "เปิดโหมดจัดวางแล้ว") : "ปิดโหมดแก้ไขแล้ว");
  }

  function setView(v: ViewMode): void {
    const wasEditing = editMode;
    const decorOpen = decorTools?.open ?? false;
    const devicesOpen = deviceTools?.openedByUser ?? false; // one it opened by itself in 3D does not follow into 2D
    if (editMode && v !== viewMode) setEdit(false);
    viewMode = v;
    try { localStorage.setItem(VIEW_KEY, v); } catch { /* private mode */ }
    btn3d.setAttribute("aria-pressed", String(v === "3d"));
    btn2d.setAttribute("aria-pressed", String(v === "2d"));
    sceneHost.hidden = v === "2d";
    planHost.hidden = v === "3d";
    topBtn.hidden = v === "2d";
    camHelp.button.hidden = v === "2d";
    shadowBtn.hidden = v === "2d";
    showServerRoomTools();
    if (v === "2d" && !camHelp.panel.hidden) camHelp.button.click();
    editLabel.textContent = v === "2d" ? "แก้ผัง" : "โหมดจัดวาง";
    editBtn?.setAttribute("aria-label", editLabel.textContent);
    if (editBtn) editBtn.hidden = v === "2d" ? !canPlan : !canMove;
    if (wasEditing) setEdit(true);
    if (wasEditing) { decorTools?.setOpen(decorOpen); if (devicesOpen) deviceTools?.setOpen(true, true); }
  }

  // Escape closes the device drawer from anywhere except a text field or an open dialog
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !root.isConnected || !drawer.el.classList.contains("on")) return;
    if (isTyping(e.target) || document.querySelector("dialog[open]") || (editMode && viewMode === "2d")) return;
    if (e.defaultPrevented || !isTopPanel(drawer.el)) return; // a panel above it closes first
    e.preventDefault();
    const back = drawer.el.contains(document.activeElement) && selected
      ? mainEl.querySelector<HTMLElement>(`.asset-list [data-id="${CSS.escape(selected)}"]`) : null;
    select(null, false);
    back?.focus();
  });

  document.addEventListener("keydown", (e) => {
    const tag = (document.activeElement?.tagName ?? "").toUpperCase();
    if (!editMode || !root.isConnected || ["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;
    if (viewMode === "2d") { if (!planTools.key(e)) deviceTools?.key(e); return; }
    if (decorTools?.key(e) || deviceTools?.key(e)) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (k === "z" || k === "y")) { e.preventDefault(); void (k === "y" || e.shiftKey ? planTools.redo() : planTools.undo()); }
  });

  // §37: PageUp / PageDown step through this building's floors (not while typing or on a page)
  document.addEventListener("keydown", (e) => {
    if ((e.key !== "PageUp" && e.key !== "PageDown") || !root.isConnected || openPage || !detail || isTyping(e.target)) return;
    if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector("dialog[open]")) return;
    const here = floors.filter((f) => f.building_id === detail?.floor.building_id);
    const at = here.findIndex((f) => f.id === detail?.floor.id);
    const next = here[at + (e.key === "PageUp" ? 1 : -1)];
    if (!next) return;
    e.preventDefault();
    void openFloor(next, null, true);
  });

  // ---- floors & deep links
  function setUrl(level: number, asset: string | null, push: boolean): void {
    const url = routeFor(level, asset);
    if (location.pathname + location.search === url) return;
    try {
      if (push) history.pushState({ itops: 1 }, "", url);
      else history.replaceState(history.state, "", url);
    } catch { /* sandboxed iframe */ }
    syncRail(); // a floor card on the dashboard closes the page first, then lands here
  }

  function renderFloors(): void {
    // the selected floor button already shows the name; keep the label for screen readers only
    floorName.classList.toggle("sr-only", floors.length > 0);
    floorName.setAttribute("aria-live", "polite");
    // Q21: "ชั้น" once, then the numbers; a floor with another name shows it whole; the full name is spoken
    const here = detail ? floors.filter((f) => f.building_id === detail?.floor.building_id) : floors;
    const labels = here.map((f) => floorLabel(f.name, f.level));
    floorNav.replaceChildren(
      ...(labels.some((l) => l.text !== l.name) ? [h("span", { class: "fl-pre", "aria-hidden": "true" }, "ชั้น")] : []),
      ...here.map((f, i) => {
        const l = labels[i] ?? { text: f.name, name: f.name };
        const b = h("button", { class: "tg", "data-level": String(f.level), "aria-pressed": String(f.id === detail?.floor.id),
          "aria-label": l.name, title: l.name }, l.text);
        b.addEventListener("click", () => { if (f.id !== detail?.floor.id) void openFloor(f, null, true); });
        return b;
      }), ...(addFloorBtn ? [addFloorBtn] : []));
    picker.set(places, detail?.floor ?? null);
    headerFit?.fit();
  }

  async function loadFloors(): Promise<void> {
    const [buildings, siteList] = await Promise.all([floorsApi.buildings(), sitesApi.list().catch(() => [])]);
    floors = buildings.flatMap((b) => b.floors).sort((a, b) => a.level - b.level);
    places = placesFrom(buildings, siteList.filter((x) => x.status !== "closed"), HQ_ID);
    for (const b of buildings) for (const f of b.floors) buildingOf.set(f.id, b.name);
  }

  /** Show a floor (and optionally open a device on it). push = add a browser history entry. */
  async function openFloor(f: Floor, asset: string | null, push: boolean): Promise<void> {
    try {
      wantedFloor = f.id;
      const mine = ++loadSeq;
      const d = await floorsApi.floor(f.id);
      if (wantedFloor !== f.id) return; // another floor was asked for meanwhile
      if (mine !== loadSeq && detail?.floor.id === f.id) return; // a newer load of this floor is on its way
      if (detail?.floor.id !== d.floor.id) {
        selected = null;
        drawer.hide();
      }
      apply(d);
      const here = asset && d.assets.some((x) => x.asset.id === asset) ? asset : null;
      setUrl(d.floor.level, here, push);
      renderFloors();
      status.textContent = "";
      if (here) select(here, true);
    } catch (e) {
      say(errText(e));
    }
  }

  /** Deep link to a device that isn't on the floor in the link: go where it actually is. */
  async function followAsset(asset: string): Promise<boolean> {
    try {
      const p = await floorsApi.placement(asset);
      let floorId = p.floor_id;
      if (!floorId && p.container_id) floorId = (await floorsApi.placement(p.container_id)).floor_id;
      const f = floors.find((x) => x.id === floorId);
      if (!f) return false;
      await openFloor(f, asset, false);
      return true;
    } catch {
      return false;
    }
  }

  /** follow = a link opened from outside: go to the device's real floor if it moved.
   *  Back/forward don't follow, so history steps stay where they were. */
  async function openRoute(push: boolean, follow: boolean): Promise<void> {
    const r = parseRoute(location.pathname, location.search);
    const f = floors.find((x) => x.level === r.level) ?? floors[0];
    if (!f) { renderFloors(); return; } // no floor yet: still show "add floor" (it creates the first building)
    await openFloor(f, r.asset, push);
    if (follow && r.asset && !detail?.assets.some((x) => x.asset.id === r.asset)) {
      if (!(await followAsset(r.asset))) say("ไม่พบอุปกรณ์ตามลิงก์บนชั้นนี้");
    }
  }

  async function moveToFloor(id: string, floorId: string): Promise<void> {
    const p = placementOf(id);
    const f = floors.find((x) => x.id === floorId);
    if (!p || !f || p.mode !== "floor") return;
    await floorsApi.place(id, { mode: "floor", version: p.version, floor_id: f.id,
      x_m: Math.round(f.width_m / 2 * 100) / 100, y_m: Math.round(f.depth_m / 2 * 100) / 100,
      z_m: p.z_m ?? 0, rotation_deg: p.rotation_deg ?? 0, mount: p.mount });
    await openFloor(f, id, true);
    say(`ย้ายไป${f.name}แล้ว — วางไว้กลางชั้น ลากไปตำแหน่งที่ต้องการได้`);
  }

  function openFloorForm(): void {
    const cur = detail?.floor;
    const level = Math.max(0, ...floors.map((f) => f.level)) + 1;
    const err = h("p", { class: "err", role: "alert" });
    const num = (name: string, label: string, value: number, step = "0.1") =>
      h("label", { class: "fld" }, label, h("input", { name, type: "number", step, value: String(value), required: true }));
    const nameIn = h("input", { name: "name", value: `ชั้น ${level}`, maxlength: "64" });
    const levelIn = h("input", { name: "level", type: "number", step: "1", value: String(level) });
    levelIn.addEventListener("input", () => {
      if (/^ชั้น -?\d*$/.test(nameIn.value)) nameIn.value = `ชั้น ${levelIn.value}`;
    });
    const cancel = h("button", { class: "btn", type: "button" }, "ยกเลิก");
    // a fresh install has no building yet: the first floor names its building too
    const firstBuilding = !cur && floors.length === 0;
    const form = h("form", { id: "floor-form", class: "card form", novalidate: true },
      h("h2", {}, firstBuilding ? "สร้างอาคารและชั้นแรก" : "เพิ่มชั้น"),
      firstBuilding ? h("div", { class: "grid2" },
        h("label", { class: "fld" }, "ชื่ออาคาร", h("input", { name: "building_name", value: "อาคารสำนักงาน", maxlength: "128" })),
        h("label", { class: "fld" }, "รหัสอาคาร", h("input", { name: "building_code", value: "HQ", maxlength: "32" }))) : null,
      h("div", { class: "grid2" },
        h("label", { class: "fld" }, "ชั้นที่", levelIn), h("label", { class: "fld" }, "ชื่อ", nameIn),
        num("width_m", "กว้าง (m)", cur?.width_m ?? 24), num("depth_m", "ลึก (m)", cur?.depth_m ?? 12),
        num("height_m", "สูงจากพื้นถึงเพดาน (m)", cur?.height_m ?? 2.7)),
      h("p", { class: "note" }, "ขนาดปรับทีหลังได้ · วาดห้อง/ผนังได้ที่มุมมอง 2D"),
      err,
      h("div", { class: "row" }, h("button", { class: "btn pri", type: "submit" }, "เพิ่มชั้น"), cancel));
    const modal = h("div", { class: "modal", role: "dialog", "aria-modal": "true", "aria-label": "เพิ่มชั้น" }, form);
    const close = () => modal.remove();
    cancel.addEventListener("click", close);
    modal.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Escape") close(); });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const n = (k: string) => Number(String(fd.get(k) ?? "").trim() || NaN);
      const body = { building_id: cur?.building_id ?? "", level: n("level"), name: String(fd.get("name") ?? "").trim(),
        width_m: n("width_m"), depth_m: n("depth_m"), height_m: n("height_m") };
      const bName = String(fd.get("building_name") ?? "").trim();
      const bCode = String(fd.get("building_code") ?? "").trim();
      if (!body.building_id && !firstBuilding) { err.textContent = "ยังไม่มีอาคารในระบบ"; return; }
      if (firstBuilding && (!bName || !/^\S+$/.test(bCode))) { err.textContent = "กรุณาใส่ชื่ออาคารและรหัสอาคาร (ไม่มีช่องว่าง)"; return; }
      if (!Number.isInteger(body.level) || body.level < -5 || body.level > 200) { err.textContent = "เลขชั้นต้องเป็นจำนวนเต็ม -5 ถึง 200"; return; }
      if (!body.name) { err.textContent = "กรุณาใส่ชื่อชั้น"; return; }
      if (!(body.width_m >= 1 && body.width_m <= 500 && body.depth_m >= 1 && body.depth_m <= 500)) {
        err.textContent = "ขนาดชั้นต้องอยู่ระหว่าง 1–500 m"; return;
      }
      if (!(body.height_m >= 2 && body.height_m <= 20)) { err.textContent = "ความสูงต้องอยู่ระหว่าง 2–20 m"; return; }
      const building = firstBuilding ? floorsApi.createBuilding({ code: bCode, name: bName }).then((b) => b.id) : Promise.resolve(body.building_id);
      building.then((building_id) => floorsApi.createFloor({ ...body, building_id })).then(async (f) => {
        close();
        await loadFloors();
        await openFloor(floors.find((x) => x.id === f.id) ?? f, null, true);
        say(`เพิ่ม${f.name}แล้ว — เปิดมุมมอง 2D เพื่อวาดผังหรืออัปโหลดแบบแปลน`);
      }).catch((e2: unknown) => { err.textContent = errText(e2); });
    });
    root.append(modal);
    levelIn.focus();
  }

  const onPop = () => {
    const p = pageAt(location.pathname);
    showPage(p, false);
    if (p) return;
    void openRoute(false, false);
  };
  window.addEventListener("popstate", onPop);

  function renderRacks(): void {
    if (!detail) return;
    const racks = detail.assets.filter((pa) => pa.asset.id in (detail?.racks ?? {}));
    rackList.replaceChildren(...(racks.length ? racks.map((pa) => {
      const cap = detail?.racks[pa.asset.id] ?? null;
      const used = (detail?.assets ?? []).filter((x) => x.placement.container_id === pa.asset.id)
        .reduce((s, x) => s + (x.placement.u_height ?? 0), 0);
      const b = h("button", { class: "rc", "data-id": pa.asset.id },
        h("b", {}, icon("server-cog"), pa.asset.name),
        h("small", {}, cap ? `ใช้ ${used}/${cap} U · ว่าง ${cap - used} U` : "ไม่แบ่งช่อง U"));
      b.addEventListener("click", () => select(pa.asset.id, true));
      return b;
    }) : [h("p", { class: "empty" }, "ชั้นนี้ยังไม่มีตู้ Rack")]));
  }

  function showServerRoomTools(): void {
    const has3d = viewMode === "3d";
    if (!has3d) tour.stop();
    tour.el.hidden = !has3d || tour.el.querySelector("button[data-rack]") === null;
    effectsBtn.hidden = !has3d || !detail?.assets.some((a) => a.asset.type_code === "aircon");
  }

  // q-perf-dash: a page (the dashboard at "/") covers the floor view; building its 3D scene and 2D plan there
  // blocked the page for seconds. The floor's data still loads; its views are built when no page covers them.
  let pageAhead = false;
  let viewsFor: FloorDetail | null = null;
  function buildViews(): void {
    const d = viewsFor;
    if (!d) return;
    viewsFor = null;
    scene?.load(d, types);
    plan?.load(d, types);
    if (selected) scene?.select(selected, false);
    paintStatus();
  }

  function apply(d: FloorDetail): void {
    const moved = detail?.floor.id !== d.floor.id;
    if (detail && moved) planTools.reset();
    detail = d;
    floorName.textContent = d.floor.name;
    list.setData(d, types);
    renderRacks();
    tour.setRacks(Object.keys(d.racks).map((id) => {
      const a = d.assets.find((x) => x.asset.id === id)?.asset;
      return { id, name: d.rack_labels?.[id]?.title || a?.name || "ตู้" };
    }).filter((r) => d.assets.some((x) => x.asset.id === r.id && x.placement.mode === "floor")));
    const covered = pageAhead || openPage !== null;
    viewsFor = covered ? d : null;
    if (!covered) scene?.load(d, types);
    showServerRoomTools();
    if (!covered) plan?.load(d, types);
    planTools.refresh(d);
    paintOverview();
    if (moved) void floorInfo.update(d);
    if (selected) {
      list.setSelected(selected);
      scene?.select(selected, false);
    }
    drawer.refresh();
    if (moved) { statusMap = new Map(); void pollNow(); beat(); } // another floor: ask now
    else paintStatus(); // the models were rebuilt: put their lights back
  }

  // Floor loads can overlap (a save's reload while the next key's save is already done): only the newest one is
  // shown, and every caller waits for it, so nobody acts on a floor older than what the server already has.
  let loadSeq = 0;
  let wantedFloor: string | null = null; // the floor last asked for (a reload of the one before must not win)
  let latestLoad: Promise<void> = Promise.resolve();
  async function reload(): Promise<void> {
    if (!detail) return;
    const mine = ++loadSeq;
    const run = floorsApi.floor(detail.floor.id).then((d) => { if (mine === loadSeq && d.floor.id === (wantedFloor ?? d.floor.id)) apply(d); }, () => { /* keep the last good data */ });
    latestLoad = run;
    let waited: Promise<void> = run;
    await run;
    while (latestLoad !== waited) { waited = latestLoad; await waited; }
  }

  async function load(): Promise<void> {
    try {
      const [, typeList] = await Promise.all([loadFloors(), floorsApi.types()]);
      for (const t of typeList) types.set(t.code, t);
      renderFloors();
      if (!floors.length) {
        floorName.textContent = "ยังไม่มีชั้น";
        status.textContent = "ยังไม่มีผังชั้นในระบบ — ผู้ดูแลระบบรัน: uv run python -m app.seed floor1";
        return;
      }
      // home is the dashboard; /floors/... links still open the floor
      const want = pageAt(location.pathname) ?? (location.pathname === "/" ? "dashboard" : null);
      const wantQuery = location.search; // the table keeps its filters in the query, /org its view (?view=tree)
      const wantHash = location.hash; // a page's tab, e.g. /database#integrations
      const wantPath = location.pathname; // a page's own address, e.g. /software/<id>
      pageAhead = !!(want && PAGES[want].allowed);
      await openRoute(false, true);
      if (want && !PAGES[want].allowed) say("ไม่มีสิทธิ์เปิดหน้านี้ — หน้านี้สำหรับผู้ใช้ที่มีสิทธิ์สูงกว่าบัญชีของคุณ ติดต่อ IT System หากต้องใช้"); // UX.50
      if (want && PAGES[want].allowed) {
        history.replaceState(history.state, "", (pageAt(wantPath) ? wantPath : "/" + want) + (want === "dashboard" || want === "assets" ? wantQuery : "") + wantHash); // the floor underneath rewrote it; keep /assets, /software/<id>
        showPage(want, false);
      }
    } catch (e) {
      status.textContent = e instanceof ApiError ? e.message : "โหลดข้อมูลชั้นไม่ได้";
    }
  }

  try {
    scene = new FloorScene(sceneHost, {
      onPick: (id) => select(id, false),
      onUserInput: () => tour.stop(),
      onMove: (id, x, y) => void deviceTools?.moveTo(id, x, y),
      ...(decorTools ? { onPickDecor: (id: string | null) => decorTools.pick(id),
        onMoveDecor: (id: string, x: number, y: number, drop: boolean) => decorTools.moveDrag(id, x, y, drop) } : {}),
    });
    scene.setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
    if (!shadowsOn) scene.setShadows(false);
    if (!labelsOn) scene.setLabels(false);
    if (import.meta.env.MODE === "e2e") (window as unknown as { __itopsScene?: FloorScene }).__itopsScene = scene;
  } catch {
    sceneHost.append(h("p", { class: "note fallback" }, "เบราว์เซอร์นี้แสดงผล 3 มิติไม่ได้ (WebGL) — ใช้รายการอุปกรณ์ด้านซ้ายแทน"));
  }
  plan = new PlanView(planHost, planTools.handlers);
  if (!labelsOn) plan.setLabels(false);
  setView(viewMode);
  void load();

  const header = h("header", { class: "top" },
    sbBtn,
    brand(),
    floorName,
    picker.el,
    search.el,
    h("span", { class: "sp" }),
    bell,
    presence.el,
    themeBtn,
    userMenu({ name: user.display_name, role: th.roles[user.role], items: [[securityBtn, "ความปลอดภัย"], [panelsBtn, "จัดหน้าต่างใหม่"], [logout, "ออกจากระบบ", "down"]] }));
  // §37: the module menu beside every page; an item goes where its address says, the way Back would
  function go(item: NavItem): void {
    const p = pageAt(new URL(item.href, location.origin).pathname);
    if (location.pathname + location.hash !== item.href) history.pushState({ itops: 1 }, "", item.href);
    if (p && openPage?.name === p) showPage(null, false); // reopen: the page reads its tab from the address
    onPop();
    syncRail();
  }
  const navItems = NAV_ITEMS.filter((i) => i.perms.every((x) => can(user, x)));
  rail = createSideRail({ items: navItems, onGo: go });
  bbar = createBottomBar({ items: navItems, onGo: go, onAlerts: () => bell.click() });
  window.addEventListener("itops:route", syncRail); // a page changed its tab (replaceState: no popstate)
  syncRail();
  const root = h("div", { class: "shell" }, h("a", { class: "skip", href: "#stage" }, "ข้ามไปยังผังชั้น"), header,
    h("div", { class: "shell-body" }, rail.el, mainEl), bbar.el);
  headerFit = keepFitted(header); // Q21: one row on a computer, whatever is added
  // stop the render loop when this view is replaced (e.g. on logout)
  new MutationObserver((_, obs) => {
    if (!root.isConnected) { search.dispose(); picker.dispose(); headerFit?.dispose(); rail?.dispose(); bbar?.dispose(); window.removeEventListener("itops:route", syncRail); scene?.dispose(); camHelp.dispose(); clearTimeout(pollTimer); clearTimeout(beatTimer); clearTimeout(beatSoon); presence.dispose(); document.removeEventListener("visibilitychange", onVisible); for (const f of floating) f.dispose(); window.removeEventListener("popstate", onPop); obs.disconnect(); }
  }).observe(document.body, { childList: true, subtree: true });
  return root;
}
