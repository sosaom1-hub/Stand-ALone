import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuditItem } from "../src/api/audit";
import { dateOnly } from "../src/lib/format";
import { createAuditPage } from "../src/pages/audit";
import { type Route, flush, server } from "./helpers";

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

const it_ = (id: number, o: Partial<AuditItem> = {}): AuditItem => ({ source: "audit", id, at: "2026-12-02T03:00:00Z", user_id: "u1",
  user_name: "สมชาย", module: "sites", action: "site_update", target_id: "e" + id, target: "S-00" + id,
  changes: [{ field: "position", before: "Clerk", after: "Lead" }, { field: "phone", before: "[redacted]", after: "[redacted]" }],
  extra: {}, ...o });
const page = (items: AuditItem[], total: number, p = 1) => ({ items, total, page: p, page_size: 50 });
const OPTS = { modules: ["assets", "sites"], actions: ["site_update", "update"], users: [{ id: "u1", name: "สมชาย" }] };

async function mount(routes: Route[]) {
  const calls = server([["GET", "/audit/options", 200, OPTS], ...routes]);
  const p = createAuditPage({ onClose: vi.fn() });
  document.body.append(p.el);
  await p.refresh();
  await flush();
  return { calls, el: p.el };
}

describe("audit page (SPEC §45)", () => {
  it("lists who did what with a total, and a row opens into before and after, sealed values masked", async () => {
    const { el } = await mount([["GET", "/audit?page_size=50", 200, page([it_(2), it_(1, { source: "revision", module: "assets",
      action: "update", target: "Core Switch", target_id: "a1" })], 2)]]);
    expect(el.querySelector("h2")?.textContent).toBe("Audit Log");
    expect(el.querySelectorAll("[data-audit]").length).toBe(2);
    expect(el.querySelector("[data-count]")?.textContent).toBe("2 รายการ");
    const row = el.querySelector<HTMLDetailsElement>('[data-audit="audit-2"]')!;
    expect(row.querySelector("summary")?.textContent).toContain("สมชาย");
    expect(row.querySelector("summary")?.textContent).toContain("ไซต์งาน");
    expect(row.querySelector("summary")?.textContent).toContain("S-002");
    const cells = [...row.querySelectorAll("tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent));
    expect(cells).toEqual([["ตำแหน่ง", "Clerk", "Lead"], ["เบอร์โทร", "(เปลี่ยน)", "(เปลี่ยน)"]]);
    expect(el.querySelector('[data-audit="revision-1"] a[data-link]')?.getAttribute("href")).toBe("/assets?q=Core%20Switch");
    expect([...el.querySelectorAll<HTMLOptionElement>("select[name=module] option")].map((o) => o.textContent)).toContain("ไซต์งาน");
  });

  it("speaks Thai: actions and fields have Thai names (raw code in the tooltip), and an unnamed target is module + short id (q-audit-polish)", async () => {
    const { el } = await mount([["GET", "/audit?page_size=50", 200, page([
      it_(3),
      it_(2, { source: "revision", module: "fixtures", action: "create", target: "", target_id: "0be882c4-ad12-4b40-b5cd-194da584a83b", changes: [] }),
      it_(1, { module: "users", action: "login", target: "e2e · E2E", changes: [] }),
    ], 3)]]);
    const act = (id: string) => el.querySelector(`[data-audit="${id}"] .au-act`)!;
    expect(act("audit-3").textContent).toBe("แก้ไข");
    expect(act("audit-3").getAttribute("title")).toBe("site_update");
    expect(act("revision-2").textContent).toBe("สร้าง");
    expect(act("audit-1").textContent).toBe("เข้าระบบ");
    const field = el.querySelector('[data-audit="audit-3"] tbody td')!;
    expect(field.textContent).toBe("ตำแหน่ง");
    expect(field.getAttribute("title")).toBe("position");
    expect(el.querySelector('[data-audit="revision-2"] .au-target')?.textContent).toBe("วัตถุบนผัง #0be882c4");
  });

  it("asks again with every filter, and the Excel link carries the same filters", async () => {
    const { el, calls } = await mount([
      ["GET", "/audit?page_size=50", 200, page([it_(1)], 1)],
      ["GET", "/audit?from=2026-12-01&to=2026-12-02&user=u1&module=sites&action=site_update&q=S-001&page_size=50", 200, page([], 0)],
    ]);
    const set = (sel: string, v: string) => { const c = el.querySelector<HTMLInputElement>(sel)!; c.value = v; };
    set("input[name=from]", "2026-12-01"); set("input[name=to]", "2026-12-02"); set("select[name=user]", "u1");
    set("select[name=module]", "sites"); set("select[name=action]", "site_update"); set("input[name=q]", "S-001");
    el.querySelector("input[name=q]")!.dispatchEvent(new Event("change"));
    await flush();
    expect(calls.some((c) => c.path.includes("q=S-001"))).toBe(true);
    expect(el.querySelector("[data-count]")?.textContent).toBe("0 รายการ");
    expect(el.querySelector("a[data-export]")?.getAttribute("href"))
      .toBe("/api/v1/audit/export?from=2026-12-01&to=2026-12-02&user=u1&module=sites&action=site_update&q=S-001");
  });

  it("never drops rows silently: 'โหลดเพิ่ม' fetches the next page until all are shown", async () => {
    const { el } = await mount([
      ["GET", "/audit?page_size=50", 200, page([it_(3), it_(2)], 3)],
      ["GET", "/audit?page=2&page_size=50", 200, page([it_(1)], 3, 2)],
    ]);
    const more = el.querySelector<HTMLButtonElement>("[data-more]")!;
    expect(more.hidden).toBe(false);
    more.click();
    await flush();
    expect(el.querySelectorAll("[data-audit]").length).toBe(3);
    expect(more.hidden).toBe(true);
  });
  it("reads plainly: Thai field names, yes/no, Thai codes and dates, and a create shows a summary without opening (q-audit-readable)", async () => {
    const { el } = await mount([["GET", "/audit?page_size=50", 200, page([
      it_(2, { source: "revision", module: "assets", action: "create", target: "NB-0001 · Notebook A", target_id: "a1", changes: [
        { field: "vendor", before: null, after: "Dell" }, { field: "model", before: null, after: "Latitude 5440" },
        { field: "type_code", before: null, after: "โน้ตบุ๊ก" }, { field: "is_asset", before: null, after: true },
        { field: "lifecycle", before: null, after: "in_use" }, { field: "purchase_date", before: null, after: "2026-01-15" }] }),
      it_(1, { module: "sites", action: "site_create", target: "S-RD1", changes: [
        { field: "kind", before: null, after: "construction" }, { field: "status", before: null, after: "active" },
        { field: "lat", before: null, after: 13.7563 }] }),
    ], 2)]]);
    const cells = (id: string) => [...el.querySelectorAll(`[data-audit="${id}"] tbody tr`)].map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent));
    expect(cells("revision-2")).toEqual([
      ["ผู้ผลิต", "—", "Dell"], ["รุ่น", "—", "Latitude 5440"], ["ประเภท", "—", "โน้ตบุ๊ก"], ["เป็นทรัพย์สิน", "—", "ใช่"],
      ["สถานะการใช้งาน", "—", "ใช้งาน"], ["วันที่ซื้อ", "—", dateOnly("2026-01-15")]]);
    expect(cells("audit-1")).toEqual([["ชนิด", "—", "ไซต์งาน/โครงการ"], ["สถานะ", "—", "เปิดอยู่"], ["ละติจูด", "—", "13.7563"]]);
    expect(el.querySelector('[data-audit="revision-2"] .au-sum')?.textContent).toBe("โน้ตบุ๊ก · Dell · Latitude 5440");
    expect(el.querySelector('[data-audit="audit-1"] .au-sum')?.textContent).toBe("ไซต์งาน/โครงการ · เปิดอยู่");
  });
});
