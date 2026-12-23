import { afterEach, describe, expect, it, vi } from "vitest";
import { createBottomBar } from "../src/ui/bottom-bar";
import { NAV_ITEMS, type NavItem } from "../src/ui/nav-items";

afterEach(() => { document.body.replaceChildren(); });

const bar = (items: NavItem[] = NAV_ITEMS) => {
  const onGo = vi.fn();
  const b = createBottomBar({ items, onGo });
  document.body.append(b.el);
  const btns = () => [...b.el.querySelectorAll(".bb > .bb-btn")].map((x) => x.textContent);
  const more = b.el.querySelector<HTMLButtonElement>(".bb-more") as HTMLButtonElement;
  const sheet = b.el.querySelector<HTMLElement>("#bb-sheet") as HTMLElement;
  return { b, onGo, btns, more, sheet };
};

describe("phone bottom bar (§37 NV.3)", () => {
  it("has four buttons: home, floors, assets, more; fewer when a page is not allowed", () => {
    expect(bar().btns()).toEqual(["หน้าแรก", "ผัง", "ทรัพย์สิน", "เพิ่มเติม"]);
    document.body.replaceChildren();
    expect(bar(NAV_ITEMS.filter((i) => i.key !== "assets")).btns()).toEqual(["หน้าแรก", "ผัง", "เพิ่มเติม"]);
  });

  it("'more' opens a sheet with every menu item in the rail's groups, Escape closes it back to the button", () => {
    const { b, more, sheet } = bar();
    expect(sheet.hidden).toBe(true);
    more.click();
    expect(sheet.hidden).toBe(false);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect([...sheet.querySelectorAll(".bb-row")].map((a) => a.getAttribute("data-key"))).toEqual(NAV_ITEMS.map((i) => i.key));
    expect([...sheet.querySelectorAll(".bb-gh")].map((x) => x.textContent)).toEqual(["ภาพรวม", "ทรัพย์สิน", "งานประจำ", "ระบบ"]);
    expect(document.activeElement?.classList.contains("bb-row")).toBe(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(sheet.hidden).toBe(true);
    expect(document.activeElement).toBe(more);
    b.dispose();
  });

  it("a tap goes through onGo (and closes the sheet); a ctrl-click is left to the browser", () => {
    const { onGo, more, sheet } = bar();
    more.click();
    const users = sheet.querySelector<HTMLAnchorElement>("[data-key=users]") as HTMLAnchorElement;
    users.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(onGo).toHaveBeenCalledWith(expect.objectContaining({ key: "users" }));
    expect(sheet.hidden).toBe(true);
    const e = new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true });
    users.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
    expect(onGo).toHaveBeenCalledTimes(1);
  });

  it("marks the open page; a page only in the sheet lights 'more'", () => {
    const { b, more } = bar();
    b.setCurrent("/assets", "");
    expect(b.el.querySelector(".bb > [aria-current=page]")?.getAttribute("data-key")).toBe("assets");
    expect(more.classList.contains("on")).toBe(false);
    b.setCurrent("/users", "");
    expect(b.el.querySelector(".bb > [aria-current=page]")).toBeNull();
    expect(b.el.querySelector(".bb-sheet [aria-current=page]")?.getAttribute("data-key")).toBe("users");
    expect(more.classList.contains("on")).toBe(true);
  });

  it("NV.4 on a phone: the sheet's rows carry the rail's numbers, 'more' shows their sum and the bell is the sheet's first row", () => {
    const onAlerts = vi.fn();
    const b = createBottomBar({ items: NAV_ITEMS, onGo: vi.fn(), onAlerts });
    document.body.append(b.el);
    const more = b.el.querySelector(".bb-more") as HTMLButtonElement;
    const badge = (sel: string) => b.el.querySelector(`${sel} .rail-badge`)?.textContent ?? null;
    expect(badge(".bb-more")).toBeNull();
    b.setBadges({ reports: 3, sites: 120 });
    b.setAlerts(2);
    expect(badge('.bb-row[data-key="reports"]')).toBe("3");
    expect(badge('.bb-row[data-key="sites"]')).toBe("99+");
    expect(badge(".bb-bell")).toBe("2");
    expect(badge(".bb-more")).toBe("99+");
    expect(more.getAttribute("aria-label")).toContain("125");
    b.setBadges({});
    b.setAlerts(0);
    expect(badge(".bb-more")).toBeNull();
    expect(more.hasAttribute("aria-label")).toBe(false);
    more.click();
    const bell = b.el.querySelector<HTMLButtonElement>("#bb-sheet .bb-bell") as HTMLButtonElement;
    bell.click();
    expect(onAlerts).toHaveBeenCalledOnce();
    expect((b.el.querySelector("#bb-sheet") as HTMLElement).hidden).toBe(true);
    b.dispose();
  });
});
