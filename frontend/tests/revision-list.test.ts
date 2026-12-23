import { afterEach, describe, expect, it, vi } from "vitest";
import type { Revision } from "../src/api/revisions";
import { diffRows, fmtValue } from "../src/lib/revisions";
import { createRevisionList } from "../src/ui/revision-list";
import { flush, server } from "./helpers";

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

export const rev = (o: Partial<Revision>): Revision => ({
  id: 7, at: "2026-11-11T07:30:00Z", user_id: "u1", user_name: "สมชาย", request_id: "r", entity: "asset", entity_id: "a1",
  action: "update", before: { name: "PC", vendor: "Dell", updated_by_id: "u0" }, after: { name: "PC", vendor: "HP", updated_by_id: "u1" },
  reverts_id: null, reverted_by: null, changed: ["updated_by_id", "vendor"], label: "PC บัญชี", revertible: true, ...o,
});

describe("revision helpers", () => {
  it("lists what changed in Thai, leaving out bookkeeping", () => {
    expect(diffRows(rev({}))).toEqual([{ field: "vendor", label: "ผู้ผลิต", before: "Dell", after: "HP" }]);
  });

  it("formats values for people", () => {
    expect(fmtValue("is_asset", false)).toBe("ไม่เป็นทรัพย์สิน");
    expect(fmtValue("lifecycle", "spare")).toBe("สำรอง");
    expect(fmtValue("notes", null)).toBe("—");
    expect(fmtValue("notes", "")).toBe("—");
    expect(fmtValue("floor_id", "0b8c2f4e-1111-2222-3333-444455556666")).toBe("#0b8c2f4e");
    expect(fmtValue("polygon", [[0, 0], [1, 0]])).toBe("[[0,0],[1,0]]");
    expect(fmtValue("enabled", true)).toBe("ใช่");
  });
});

describe("revision list", () => {
  function mount(canRevert = true) {
    const onReverted = vi.fn();
    const l = createRevisionList({ canRevert, showEntity: true, onReverted });
    document.body.append(l.el);
    return { l, onReverted };
  }

  it("shows action, who, when and before → after; user text stays text", () => {
    const { l } = mount();
    l.set([rev({ label: "<img src=x>" })]);
    const li = l.el.querySelector<HTMLElement>('[data-rev="7"]')!;
    expect(li.textContent).toContain("แก้ไข");
    expect(li.textContent).toContain("สมชาย");
    expect(li.textContent).toContain("11 พ.ย. 2569 14:30");
    expect(li.querySelector(".rev-diff .before")?.textContent).toBe("Dell");
    expect(li.querySelector(".rev-diff .after")?.textContent).toBe("HP");
    expect(li.querySelector("img")).toBeNull();
    expect(li.textContent).toContain("<img src=x>");
  });

  it("says when a row was already reverted and offers no button", () => {
    const { l } = mount();
    l.set([rev({ revertible: false, reverted_by: 9 }), rev({ id: 9, action: "revert", reverts_id: 7 })]);
    expect(l.el.querySelector('[data-rev="7"] [data-act="revert"]')).toBeNull();
    expect(l.el.querySelector('[data-rev="7"]')?.textContent).toContain("ย้อนแล้ว");
    expect(l.el.querySelector('[data-rev="9"]')?.textContent).toContain("ย้อนรายการ #7");
  });

  it("hides the button without the permission", () => {
    const { l } = mount(false);
    l.set([rev({})]);
    expect(l.el.querySelector('[data-act="revert"]')).toBeNull();
  });

  it("asks once more, then reverts and tells the caller", async () => {
    const calls = server([["POST", "/revisions/7/revert", 200, { revision_id: 10 }]]);
    const { l, onReverted } = mount();
    l.set([rev({})]);
    const b = l.el.querySelector<HTMLButtonElement>('[data-act="revert"]')!;
    b.click();
    expect(calls.length).toBe(0);
    expect(b.textContent).toContain("ยืนยันย้อนกลับ");
    b.click();
    await flush();
    expect(calls.map((c) => c.method + " " + c.path)).toEqual(["POST /revisions/7/revert"]);
    expect(onReverted).toHaveBeenCalledWith(7, 10);
  });

  it("explains a stale revert with what is there now", async () => {
    server([["POST", "/revisions/7/revert", 409, { error: { code: "REVISION_STALE", message: "ย้อนไม่ได้ — รายการนี้ถูกแก้ต่อหลังจากนั้นแล้ว",
      details: { diff: [{ field: "vendor", expected: "HP", current: "Lenovo" }], newer_id: 8 } } }]]);
    const { l, onReverted } = mount();
    l.set([rev({})]);
    const b = l.el.querySelector<HTMLButtonElement>('[data-act="revert"]')!;
    b.click(); b.click();
    await flush();
    const err = l.el.querySelector<HTMLElement>('[data-rev="7"] .rev-err')!;
    expect(err.hidden).toBe(false);
    expect(err.textContent).toContain("ถูกแก้ต่อ");
    expect(err.textContent).toContain("ผู้ผลิต");
    expect(err.textContent).toContain("Lenovo");
    expect(onReverted).not.toHaveBeenCalled();
  });
});
