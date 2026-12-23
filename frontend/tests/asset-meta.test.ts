import { afterEach, describe, expect, it, vi } from "vitest";
import { setCsrfToken } from "../src/api/client";
import type { Comment } from "../src/api/comments";
import { dateTime } from "../src/lib/format";
import { createDrawer } from "../src/ui/drawer";
import { AP, TYPES } from "./fixtures";
import { flush, server } from "./helpers";

const types = new Map(TYPES.map((t) => [t.code, t]));
afterEach(() => { vi.unstubAllGlobals(); setCsrfToken(null); });

const ref = (id: string, name: string) => ({ id, username: id, display_name: name });
const C = (o: Partial<Comment>): Comment => ({ id: "c1", asset_id: "ap1", author: ref("u-me", "ฉันเอง"),
  body: "ข้อความ", created_at: "2026-11-10T02:12:00Z", edited_at: null, deleted_at: null, deleted_by_name: null, ...o });
const META = { ...AP, is_asset: false, created_by_name: "สมชาย", updated_by_name: "สมศรี",
  created_at: "2026-11-10T02:12:00Z", updated_at: "2026-11-11T07:05:00Z" };

function open(routes: Parameters<typeof server>[0], me = { id: "u-me", canComment: true, canModerate: false }, canEdit = true) {
  const calls = server(routes);
  const d = createDrawer({ canEdit, me, types, onClose: () => {}, onSaved: () => {}, onSelect: () => {} });
  document.body.replaceChildren(d.el);
  return { d, calls };
}
const tab = (el: HTMLElement, k: string) => el.querySelector<HTMLButtonElement>(`[data-tab="${k}"]`)!.click();

describe("Thai dates (SPEC §16.5)", () => {
  it("shows Buddhist-era date and Bangkok time", () => {
    expect(dateTime("2026-11-10T02:12:00Z")).toBe("10 พ.ย. 2569 09:12");
    expect(dateTime(null)).toBe("-");
  });
});

describe("drawer: is_asset and who changed it", () => {
  it("shows 'เป็น/ไม่เป็นทรัพย์สิน' and 'added by / last changed'", async () => {
    const { d } = open([["GET", "/assets/ap1", 200, META]]);
    await d.show("ap1", "");
    expect(d.el.querySelector(".tag.own")?.textContent).toBe("ไม่เป็นทรัพย์สิน");
    expect(d.el.textContent).toContain("สถานะทรัพย์สิน");
    tab(d.el, "asset");
    expect(d.el.textContent).toContain("เพิ่มโดย");
    expect(d.el.textContent).toContain("สมชาย · 10 พ.ย. 2569 09:12");
    expect(d.el.textContent).toContain("สมศรี · 11 พ.ย. 2569 14:05");
  });

  it("changing the flag sends just that field, as a boolean", async () => {
    const { d, calls } = open([["GET", "/assets/ap1", 200, META],
      ["PATCH", "/assets/ap1", 200, { ...META, is_asset: true, version: 4 }]]);
    await d.show("ap1", "");
    tab(d.el, "asset");
    d.el.querySelector<HTMLButtonElement>("#edit-asset")!.click();
    const form = d.el.querySelector<HTMLFormElement>("form#asset-form")!;
    (form.elements.namedItem("is_asset") as HTMLSelectElement).value = "true";
    form.requestSubmit();
    await flush();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ version: 3, is_asset: true });
  });
});

describe("drawer: comments", () => {
  const LIST = [
    C({ id: "c3", body: "<img src=x onerror=alert(1)> https://evil.example", author: ref("u-other", "คนอื่น") }),
    C({ id: "c2", edited_at: "2026-11-10T03:00:00Z" }),
    C({ id: "c1", body: null, deleted_at: "2026-11-10T04:00:00Z", deleted_by_name: "หัวหน้า" }),
  ];

  it("lists comments as plain text with author, time, edited and deleted states", async () => {
    const { d } = open([["GET", "/assets/ap1", 200, META], ["GET", "/assets/ap1/comments", 200, LIST]]);
    await d.show("ap1", "");
    tab(d.el, "comments");
    await flush();
    const items = d.el.querySelectorAll("[data-comment]");
    expect(items.length).toBe(3);
    expect(d.el.querySelector("img")).toBeNull();
    expect(d.el.querySelector(".comments a")).toBeNull(); // links are not auto-linked
    expect(items[0]!.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(items[0]!.textContent).toContain("คนอื่น");
    expect(items[1]!.textContent).toContain("แก้ไขแล้ว");
    expect(items[2]!.textContent).toContain("ข้อความถูกลบ");
    // only my live comment has edit/delete; not someone else's (no moderate) nor a deleted one
    expect(items[0]!.querySelector("[data-act]")).toBeNull();
    expect(items[1]!.querySelector("[data-act=edit]")).not.toBeNull();
    expect(items[2]!.querySelector("[data-act]")).toBeNull();
  });

  it("a moderator may delete other people's comments, but not edit them", async () => {
    const { d } = open([["GET", "/assets/ap1", 200, META], ["GET", "/assets/ap1/comments", 200, LIST]],
      { id: "u-admin", canComment: true, canModerate: true });
    await d.show("ap1", "");
    tab(d.el, "comments");
    await flush();
    const first = d.el.querySelector("[data-comment=c3]")!;
    expect(first.querySelector("[data-act=delete]")).not.toBeNull();
    expect(first.querySelector("[data-act=edit]")).toBeNull();
  });

  it("posts a comment and shows it", async () => {
    const mine = C({ id: "c9", body: "เปลี่ยนสายแล้ว" });
    const { d, calls } = open([["GET", "/assets/ap1", 200, META], ["GET", "/assets/ap1/comments", 200, []],
      ["POST", "/assets/ap1/comments", 201, mine]]);
    await d.show("ap1", "");
    tab(d.el, "comments");
    await flush();
    expect(d.el.textContent).toContain("ยังไม่มีคอมเมนต์");
    const form = d.el.querySelector<HTMLFormElement>("form#comment-form")!;
    (form.elements.namedItem("body") as HTMLTextAreaElement).value = "  เปลี่ยนสายแล้ว ";
    server([["GET", "/assets/ap1/comments", 200, [mine]], ["POST", "/assets/ap1/comments", 201, mine]]);
    form.requestSubmit();
    await flush(5);
    expect(d.el.querySelector("[data-comment=c9]")?.textContent).toContain("เปลี่ยนสายแล้ว");
    expect(calls.length).toBeGreaterThan(0);
  });

  it("edits my comment in place and deletes after a confirm click", async () => {
    const calls = server([["GET", "/assets/ap1", 200, META], ["GET", "/assets/ap1/comments", 200, LIST],
      ["PATCH", "/comments/c2", 200, C({ id: "c2", body: "แก้ใหม่", edited_at: "2026-11-10T05:00:00Z" })],
      ["DELETE", "/comments/c2", 204, null]]);
    const d = createDrawer({ canEdit: true, me: { id: "u-me", canComment: true, canModerate: false }, types,
      onClose: () => {}, onSaved: () => {}, onSelect: () => {} });
    document.body.replaceChildren(d.el);
    await d.show("ap1", "");
    tab(d.el, "comments");
    await flush();
    d.el.querySelector<HTMLButtonElement>("[data-comment=c2] [data-act=edit]")!.click();
    const f = d.el.querySelector<HTMLFormElement>("[data-comment=c2] form")!;
    (f.elements.namedItem("body") as HTMLTextAreaElement).value = "แก้ใหม่";
    f.requestSubmit();
    await flush();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ body: "แก้ใหม่" });
    const del = d.el.querySelector<HTMLButtonElement>("[data-comment=c2] [data-act=delete]")!;
    del.click();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false); // first click only asks
    d.el.querySelector<HTMLButtonElement>("[data-comment=c2] [data-act=delete]")!.click();
    await flush();
    expect(calls.some((c) => c.method === "DELETE" && c.path === "/comments/c2")).toBe(true);
  });

  it("people without comment.write see comments but no form", async () => {
    const { d } = open([["GET", "/assets/ap1", 200, META], ["GET", "/assets/ap1/comments", 200, LIST]],
      { id: "u-x", canComment: false, canModerate: false });
    await d.show("ap1", "");
    tab(d.el, "comments");
    await flush();
    expect(d.el.querySelector("form#comment-form")).toBeNull();
  });
});
