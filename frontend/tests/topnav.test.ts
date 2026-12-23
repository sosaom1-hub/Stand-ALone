import { afterEach, describe, expect, it, vi } from "vitest";
import { iconButton } from "../src/ui/kit";
import { userMenu } from "../src/ui/topnav";

afterEach(() => document.body.replaceChildren());

describe("account menu", () => {
  it("the account button says whose account it is, by name and on hover (q-ux-quick)", () => {
    const um = userMenu({ name: "SOMCHAI JAIDEE", role: "ผู้ดูแลระบบ", items: [] });
    const btn = um.querySelector<HTMLButtonElement>("#user-menu-btn")!;
    expect(btn.getAttribute("aria-label")).toBe("บัญชีของฉัน: SOMCHAI JAIDEE · ผู้ดูแลระบบ");
    expect(btn.title).toBe("บัญชีของฉัน: SOMCHAI JAIDEE · ผู้ดูแลระบบ");
  });

  it("account menu opens, moves with arrows, closes on Escape / outside / pick", () => {
    const panels = iconButton({ icon: "window", label: "จัดหน้าต่างใหม่", id: "panels-reset" });
    const logout = iconButton({ icon: "log-out", label: "ออกจากระบบ", id: "logout" });
    const out = vi.fn();
    logout.addEventListener("click", out);
    const um = userMenu({ name: "สมชาย <b>ใจดี</b>", role: "ผู้ดูแลระบบ", items: [[panels, "จัดหน้าต่างใหม่"], [logout, "ออกจากระบบ", "down"]] });
    document.body.append(um);
    const btn = um.querySelector<HTMLButtonElement>("#user-menu-btn")!;
    const menu = um.querySelector<HTMLElement>("#user-menu")!;
    expect(btn.querySelector(".who")?.textContent).toContain("ผู้ดูแลระบบ");
    expect(um.querySelector(".who b")).toBeNull(); // text, not markup
    expect(menu.hidden).toBe(true);
    btn.click();
    expect(menu.hidden).toBe(false);
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(panels);
    menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(logout);
    menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(btn);
    btn.click();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(menu.hidden).toBe(true);
    btn.click();
    logout.click();
    expect(out).toHaveBeenCalledOnce();
    expect(menu.hidden).toBe(true);
    expect(logout.getAttribute("role")).toBe("menuitem");
  });
});
