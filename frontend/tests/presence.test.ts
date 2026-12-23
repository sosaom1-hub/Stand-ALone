import { afterEach, describe, expect, it, vi } from "vitest";
import type { Online } from "../src/api/presence";
import { initials, placeOf, viewersByFloor } from "../src/lib/presence";
import { createPresenceMenu } from "../src/ui/presence";

afterEach(() => { document.body.replaceChildren(); });

const p = (o: Partial<Online>): Online => ({ user_id: "u1", display_name: "สมชาย ใจดี", role: "it_support", state: "active",
  view: "dashboard", floor_id: null, floor_name: null, last_seen_at: "2026-11-11T07:00:00Z", ...o });

describe("presence helpers", () => {
  it("makes initials from the first two words, skipping Thai leading vowels", () => {
    expect(initials("สมชาย ใจดี")).toBe("สจ");
    expect(initials("เอกชัย")).toBe("อ");
    expect(initials("somchai jaidee")).toBe("SJ");
    expect(initials("  Aom  ")).toBe("A");
    expect(initials("")).toBe("?");
  });

  it("says where someone is in Thai", () => {
    expect(placeOf(p({ view: "floor", floor_id: "f1", floor_name: "ชั้น 2" }))).toBe("ชั้น 2");
    expect(placeOf(p({ view: "dashboard" }))).toBe("ภาพรวม");
    expect(placeOf(p({ view: "reports" }))).toBe("รายงาน");
    expect(placeOf(p({ view: null }))).toBe("—");
  });

  it("groups the people actively looking at each floor", () => {
    const m = viewersByFloor([
      p({ user_id: "a", view: "floor", floor_id: "f1" }),
      p({ user_id: "b", view: "floor", floor_id: "f1", state: "idle" }), // stepped away: not "looking"
      p({ user_id: "c", view: "floor", floor_id: "f2" }),
      p({ user_id: "d", view: "dashboard" }),
    ]);
    expect(m.get("f1")?.map((x) => x.user_id)).toEqual(["a"]);
    expect(m.get("f2")?.map((x) => x.user_id)).toEqual(["c"]);
    expect(m.size).toBe(2);
  });
});

describe("presence menu in the header", () => {
  const five = ["อ", "บ", "ค", "ด", "อี"].map((n, i) => p({ user_id: "u" + i, display_name: n + "คน" + i,
    state: i === 4 ? "idle" : "active", view: i === 0 ? "floor" : "dashboard", floor_id: i === 0 ? "f1" : null, floor_name: i === 0 ? "ชั้น 1" : null }));

  function mount() {
    const onOpenFloor = vi.fn();
    const m = createPresenceMenu({ meId: "u1", onOpenFloor });
    document.body.append(m.el);
    return { m, onOpenFloor, btn: m.el.querySelector<HTMLButtonElement>("button.pr-btn")! };
  }

  it("shows three avatars of the others then +N, and says how many are online (you included)", () => {
    const { m, btn } = mount();
    m.set(five);
    expect(btn.querySelectorAll(".avatar").length).toBe(3);
    // UX.7: your own initials are the account button beside it, so they are not repeated here
    expect([...btn.querySelectorAll(".avatar")].map((a) => a.getAttribute("title"))).not.toContain("บคน1");
    expect(btn.querySelector(".pr-more")?.textContent).toBe("+1");
    expect(btn.getAttribute("aria-label")).toBe("ผู้ใช้ที่ออนไลน์ 5 คน (Active 4)");
    expect(btn.title).toBe("ผู้ใช้ที่ออนไลน์ 5 คน (Active 4)"); // q-ux-quick: the initials say what they are on hover too
    expect(m.el.hidden).toBe(false);
  });

  it("alone online: an icon instead of a second copy of your own initials (UX.7)", () => {
    const { m, btn } = mount();
    m.set([five[1]!]);
    expect(btn.querySelectorAll(".avatar").length).toBe(0);
    expect(btn.querySelector("svg")).not.toBeNull();
    expect(btn.getAttribute("aria-label")).toBe("ผู้ใช้ที่ออนไลน์ 1 คน (Active 1)");
    expect(m.el.hidden).toBe(false);
  });

  it("hides itself when nobody is online", () => {
    const { m } = mount();
    m.set([]);
    expect(m.el.hidden).toBe(true);
  });

  it("opens a list with state and place; names stay text; a floor opens it", () => {
    const { m, btn, onOpenFloor } = mount();
    m.set([...five, p({ user_id: "x", display_name: "<img src=x>", view: "users" })]);
    btn.click();
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    const list = m.el.querySelector<HTMLElement>(".pr-list")!;
    expect(list.hidden).toBe(false);
    const rows = list.querySelectorAll("li");
    expect(rows.length).toBe(6);
    expect(rows[0]?.textContent).toContain("ชั้น 1");
    expect(rows[1]?.textContent).toContain("(คุณ)"); // u1 is me
    expect(list.textContent).toContain("ว่าง");
    expect(list.querySelector("img")).toBeNull();
    expect(list.textContent).toContain("<img src=x>");
    rows[0]?.querySelector<HTMLButtonElement>("[data-floor]")?.click();
    expect(onOpenFloor).toHaveBeenCalledWith("f1");
    expect(list.hidden).toBe(true);
  });

  it("closes on Escape (focus on the button or in the list) and gives focus back to the button", () => {
    const { m, btn } = mount();
    m.set(five);
    const list = m.el.querySelector<HTMLElement>(".pr-list")!;
    btn.click();
    btn.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(list.hidden).toBe(true);
    btn.click();
    list.querySelector<HTMLButtonElement>("[data-floor]")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(list.hidden).toBe(true);
    expect(document.activeElement).toBe(btn);
  });

  it("closes on a click elsewhere", () => {
    const { m, btn } = mount();
    m.set(five);
    btn.click();
    document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(m.el.querySelector<HTMLElement>(".pr-list")?.hidden).toBe(true);
  });
});
