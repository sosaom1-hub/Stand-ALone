import { afterEach, describe, expect, it, vi } from "vitest";
import type { User } from "../src/api/auth";
import type { Revision } from "../src/api/revisions";
import { createHistoryPage } from "../src/pages/history";
import { PERMS, type Route, flush, server } from "./helpers";

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

const user = (role: string): User => ({ id: "u1", username: "u", display_name: "U", email: null, role: role as User["role"],
  is_active: true, must_change_password: false, last_login_at: null, permissions: PERMS[role] ?? [] });
const r = (id: number, o: Partial<Revision> = {}): Revision => ({ id, at: "2026-11-11T07:30:00Z", user_id: "u1", user_name: "สมชาย",
  request_id: "x", entity: "asset", entity_id: "a" + id, action: "update", before: { notes: "a" }, after: { notes: "b" },
  reverts_id: null, reverted_by: null, changed: ["notes"], label: "PC " + id, revertible: true, ...o });
const page = (items: Revision[], total: number, p = 1) => ({ items, total, page: p, page_size: 50 });
const PEOPLE = [{ id: "u1", display_name: "สมชาย" }, { id: "u2", display_name: "สมศรี" }];

async function mount(routes: Route[], role = "it_system") {
  const calls = server([["GET", "/revisions/people", 200, PEOPLE], ...routes]);
  const p = createHistoryPage({ user: user(role), onClose: vi.fn() });
  document.body.append(p.el);
  await p.refresh();
  await flush();
  return { p, calls, el: p.el };
}

describe("history page", () => {
  it("lists the newest changes with a count and filters for kind, person and dates", async () => {
    const { el } = await mount([["GET", "/revisions?page_size=50", 200, page([r(2), r(1, { entity: "room", label: "ห้องประชุม" })], 2)]]);
    expect(el.querySelector("h2")?.textContent).toBe("ประวัติการเปลี่ยนแปลง");
    expect(el.querySelectorAll("[data-rev]").length).toBe(2);
    expect(el.querySelector("[data-count]")?.textContent).toBe("2 รายการ");
    expect([...el.querySelectorAll<HTMLOptionElement>("select[name=user] option")].map((o) => o.textContent)).toEqual(["ทุกคน", "สมชาย", "สมศรี"]);
    expect(el.querySelector('[data-rev="1"]')?.textContent).toContain("ห้อง");
    expect(el.querySelectorAll("[data-act=revert]").length).toBe(2);
  });

  it("re-asks the server when a filter changes", async () => {
    const { el, calls } = await mount([
      ["GET", "/revisions?page_size=50", 200, page([r(2)], 1)],
      ["GET", "/revisions?entity=room&user=u2&from=2026-11-01&to=2026-11-11&page_size=50", 200, page([], 0)],
    ]);
    const set = (sel: string, v: string) => {
      const c = el.querySelector<HTMLInputElement | HTMLSelectElement>(sel)!;
      c.value = v;
      c.dispatchEvent(new Event("change", { bubbles: true }));
    };
    set("select[name=entity]", "room");
    set("select[name=user]", "u2");
    set("input[name=from]", "2026-11-01");
    set("input[name=to]", "2026-11-11");
    await flush();
    expect(calls.at(-1)?.path).toBe("/revisions?entity=room&user=u2&from=2026-11-01&to=2026-11-11&page_size=50");
    expect(el.textContent).toContain("ไม่พบรายการตามตัวกรองนี้");
  });

  it("loads more pages on request", async () => {
    const first = Array.from({ length: 50 }, (_, i) => r(100 - i));
    const { el } = await mount([
      ["GET", "/revisions?page_size=50", 200, page(first, 51)],
      ["GET", "/revisions?page=2&page_size=50", 200, page([r(1)], 51, 2)],
    ]);
    const more = el.querySelector<HTMLButtonElement>("[data-more]")!;
    expect(more.hidden).toBe(false);
    more.click();
    await flush();
    expect(el.querySelectorAll("[data-rev]").length).toBe(51);
    expect(more.hidden).toBe(true);
  });

  it("an operator reads but cannot revert", async () => {
    const { el } = await mount([["GET", "/revisions?page_size=50", 200, page([r(2)], 1)]], "it_operator");
    expect(el.querySelector("[data-act=revert]")).toBeNull();
  });

  it("reloads after a revert so the new row shows on top", async () => {
    const { el, calls } = await mount([
      ["GET", "/revisions?page_size=50", 200, page([r(2)], 1)],
      ["POST", "/revisions/2/revert", 200, { revision_id: 3 }],
    ]);
    const b = el.querySelector<HTMLButtonElement>("[data-act=revert]")!;
    b.click(); b.click();
    await flush(6);
    expect(calls.filter((c) => c.path === "/revisions?page_size=50").length).toBe(2);
  });
});

describe("history page: timeline and quick filters", () => {
  it("groups rows under a heading per Bangkok day with a count, and shows only the time on each row", async () => {
    const { el } = await mount([["GET", "/revisions?page_size=50", 200, page([
      r(3, { at: "2026-11-11T07:30:00Z" }), r(2, { at: "2026-11-11T02:00:00Z" }), r(1, { at: "2026-11-10T16:59:00Z" })], 3)]]);
    const days = [...el.querySelectorAll<HTMLElement>(".rev-day")];
    expect(days.map((d) => d.dataset["day"])).toEqual(["2026-11-11", "2026-11-10"]);
    expect(days[0]?.textContent).toContain("2 รายการ");
    expect(el.querySelector('[data-rev="3"] time')?.textContent).toBe("14:30");
    expect(el.querySelector('[data-rev="3"] time')?.getAttribute("title")).toBe("11 พ.ย. 2569 14:30");
  });

  it("a quick range sets the dates; clearing puts every filter back", async () => {
    const { el, calls } = await mount([["GET", "/revisions?page_size=50", 200, page([r(2)], 1)]]);
    el.querySelector<HTMLButtonElement>(".hist-range [data-value=today]")!.click();
    await flush();
    const from = el.querySelector<HTMLInputElement>("input[name=from]")!;
    const to = el.querySelector<HTMLInputElement>("input[name=to]")!;
    expect(from.value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(to.value).toBe(from.value);
    expect(calls.at(-1)?.path).toContain(`from=${from.value}&to=${to.value}`);
    const reset = el.querySelector<HTMLButtonElement>("#hist-reset")!;
    expect(reset.hidden).toBe(false);
    reset.click();
    await flush();
    expect(from.value).toBe("");
    expect(reset.hidden).toBe(true);
    expect(calls.at(-1)?.path).toBe("/revisions?page_size=50");
  });
});
