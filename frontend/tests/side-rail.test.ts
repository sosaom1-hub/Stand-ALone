import { afterEach, describe, expect, it, vi } from "vitest";
import { createSideRail } from "../src/ui/side-rail";
import { NAV_ITEMS, type NavItem, navItemAt } from "../src/ui/nav-items";

afterEach(() => { document.body.replaceChildren(); localStorage.clear(); vi.restoreAllMocks(); });

const some = (...keys: string[]): NavItem[] => NAV_ITEMS.filter((i) => keys.includes(i.key));

describe("side rail (§37 NV.1)", () => {
  it("shows its groups in order, leaves out a group with nothing in it, and keeps the old button ids", () => {
    const r = createSideRail({ items: some("home", "floors", "reports"), onGo: vi.fn() });
    const heads = [...r.el.querySelectorAll(".rail-gh")].map((x) => x.textContent);
    expect(heads).toEqual(["ภาพรวม", "งานประจำ"]); // no ทรัพย์สิน, no ระบบ
    expect(r.el.getAttribute("aria-label")).toBe("เมนูหลัก");
    expect(r.el.querySelector("#dashboard-btn")?.getAttribute("href")).toBe("/dashboard");
    expect(r.el.querySelector("[data-key=reports]")?.getAttribute("href")).toBe("/reports");
  });

  it("marks the open page, by its tab when it has one", () => {
    const r = createSideRail({ items: NAV_ITEMS, onGo: vi.fn() });
    const cur = () => [...r.el.querySelectorAll("[aria-current=page]")].map((a) => a.getAttribute("data-key"));
    r.setCurrent("/reports", "#export");
    expect(cur()).toEqual(["reports"]);
    r.setCurrent("/reports", "");
    expect(cur()).toEqual(["reports"]);
    r.setCurrent("/floors/2", "");
    expect(cur()).toEqual(["floors"]);
    r.setCurrent("/sites/RY01", ""); // SPEC §38: a site's page is under ไซต์งาน
    expect(cur()).toEqual(["sites"]);
    r.setCurrent("/nowhere", "");
    expect(cur()).toEqual([]);
  });

  it("shows what waits in a module beside its item, and takes it away at zero (NV.4)", () => {
    const r = createSideRail({ items: NAV_ITEMS, onGo: vi.fn() });
    const link = (k: string) => r.el.querySelector<HTMLElement>(`[data-key="${k}"]`)!;
    r.setBadges({ reports: 3, sites: 120, audit: 0 });
    expect(link("reports").querySelector(".rail-badge")?.textContent).toBe("3");
    expect(link("reports").textContent).toContain("(รอ 3 รายการ)"); // read out, not just a coloured dot
    expect(link("sites").querySelector(".rail-badge")?.textContent).toBe("99+");
    expect(link("audit").querySelector(".rail-badge")).toBeNull();
    r.setBadges({ reports: 0 });
    expect(link("reports").querySelector(".rail-badge")).toBeNull();
    expect(link("reports").textContent).not.toContain("รอ");
  });

  it("a plain click goes through the router; a click with a modifier is left to the browser", () => {
    const onGo = vi.fn();
    const r = createSideRail({ items: some("history"), onGo });
    const a = r.el.querySelector<HTMLAnchorElement>("#history-btn")!;
    const plain = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    a.dispatchEvent(plain);
    expect(onGo).toHaveBeenCalledWith(expect.objectContaining({ key: "history" }));
    expect(plain.defaultPrevented).toBe(true);
    const ctrl = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ctrlKey: true });
    a.dispatchEvent(ctrl);
    expect(onGo).toHaveBeenCalledTimes(1);
    expect(ctrl.defaultPrevented).toBe(false);
  });

  it("narrows and widens with its button or [, remembers it, and names the icons when narrow", () => {
    const r = createSideRail({ items: some("home"), onGo: vi.fn() });
    document.body.append(r.el);
    const toggle = r.el.querySelector<HTMLButtonElement>(".rail-toggle")!;
    const wasNarrow = r.el.classList.contains("narrow");
    toggle.click();
    expect(r.el.classList.contains("narrow")).toBe(!wasNarrow);
    expect(localStorage.getItem("itops-rail")).toBe(wasNarrow ? "wide" : "narrow");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "[" }));
    expect(r.el.classList.contains("narrow")).toBe(wasNarrow);
    localStorage.setItem("itops-rail", "narrow");
    const again = createSideRail({ items: some("home"), onGo: vi.fn() });
    expect(again.el.classList.contains("narrow")).toBe(true);
    expect(again.el.querySelector("#dashboard-btn")?.getAttribute("aria-label")).toBe("หน้าแรก");
    expect(again.el.querySelector(".rail-toggle")?.getAttribute("aria-expanded")).toBe("false");
    r.dispose(); again.dispose();
  });

  it("[ typed in a field is just a character", () => {
    const r = createSideRail({ items: some("home"), onGo: vi.fn() });
    const input = document.createElement("input");
    document.body.append(r.el, input);
    const before = r.el.classList.contains("narrow");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "[", bubbles: true }));
    expect(r.el.classList.contains("narrow")).toBe(before);
    r.dispose();
  });

  it("works when the browser refuses storage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("denied"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
    const r = createSideRail({ items: some("home"), onGo: vi.fn() });
    expect(() => r.el.querySelector<HTMLButtonElement>(".rail-toggle")!.click()).not.toThrow();
    r.dispose();
  });

  it("every item names a known group, and its address leads back to it", () => {
    for (const i of NAV_ITEMS) {
      const u = new URL(i.href, "http://x");
      expect(navItemAt(NAV_ITEMS, u.pathname, u.hash)?.key).toBe(i.key);
    }
  });

  it("every item has its own icon, so the icon-only rail tells them apart (nav-rail A)", () => {
    const seen = new Map<string, string>();
    const dupes = NAV_ITEMS.flatMap((i) => { const o = seen.get(i.icon); seen.set(i.icon, i.key); return o ? [`${o}/${i.key}: ${i.icon}`] : []; });
    expect(dupes).toEqual([]);
  });

  it("folds ระบบ until opened, remembers it, opens itself for a page inside, and shows everything on a narrow rail (nav-rail B)", () => {
    localStorage.removeItem("itops-rail-fold");
    const r = createSideRail({ items: NAV_ITEMS, onGo: vi.fn() });
    const grp = r.el.querySelector<HTMLElement>("#rail-g-system")!.closest(".rail-grp")!;
    const head = r.el.querySelector<HTMLButtonElement>("button#rail-g-system")!;
    expect(grp.classList.contains("folded")).toBe(true);
    expect(head.getAttribute("aria-expanded")).toBe("false");
    head.click();
    expect(grp.classList.contains("folded")).toBe(false);
    expect(localStorage.getItem("itops-rail-fold")).toBe("system");
    head.click();
    r.setCurrent("/users", "");
    expect(grp.classList.contains("folded")).toBe(false); // the open page is never hidden
    expect(localStorage.getItem("itops-rail-fold")).toBe(""); // but that is not remembered as a choice
    r.dispose();
  });

  it("marks the parent item for pages reached from another (nav-rail B)", () => {
    expect(navItemAt(NAV_ITEMS, "/sites/HQ", "")?.key).toBe("sites");
    expect(navItemAt(NAV_ITEMS, "/import", "")?.key).toBe("assets");
    expect(navItemAt(NAV_ITEMS, "/database", "#backups")?.key).toBe("database");
  });
});
