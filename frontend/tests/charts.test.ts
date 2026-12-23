import { afterEach, describe, expect, it, vi } from "vitest";
import { donut } from "../src/ui/kit/chart/donut";
import { STATUS_ORDER, statusSegs, stackedBars } from "../src/ui/kit/chart/stacked";

const counts = { ok: 6, warn: 1, down: 2, nodata: 0, maintenance: 1, unmonitored: 3 };

afterEach(() => document.body.replaceChildren());

describe("status segments", () => {
  it("keep down and warn apart (deutan) and grey away from ok", () => {
    expect(STATUS_ORDER).toEqual(["ok", "warn", "maintenance", "down", "nodata", "unmonitored"]);
    const segs = statusSegs(counts);
    expect(segs.map((s) => s.key)).toEqual(["ok", "warn", "maintenance", "down", "nodata", "unmonitored"]);
    expect(segs.find((s) => s.key === "down")?.label).toBe("ล่ม");
  });
});

describe("stacked bars", () => {
  const rows = [
    { key: "pc", label: "คอมพิวเตอร์ <PC>", segs: statusSegs(counts) },
    { key: "sw", label: "สวิตช์", segs: statusSegs({ ok: 2, warn: 0, down: 0, nodata: 0, maintenance: 0, unmonitored: 0 }) },
  ];

  it("draws one bar per row, widths in proportion, zero segments left out, labels as text", () => {
    const fig = stackedBars({ title: "ตามประเภท", rows, onPick: vi.fn() });
    document.body.append(fig);
    const pc = [...fig.querySelectorAll<HTMLElement>('[data-row="pc"] .seg[data-seg]')];
    expect(pc.map((r) => r.dataset["seg"])).toEqual(["ok", "warn", "maintenance", "down", "unmonitored"]);
    const w = (k: string) => Number(fig.querySelector<HTMLElement>(`[data-row="pc"] .seg[data-seg="${k}"]`)?.style.flexGrow);
    expect(w("ok") / w("down")).toBe(6 / 2);
    const bw = (k: string) => parseFloat(fig.querySelector<HTMLElement>(`[data-row="${k}"] .fill`)!.style.width);
    expect(bw("pc")).toBe(100);
    expect(bw("sw")).toBeCloseTo((100 * 2) / 13, 1);
    expect(fig.querySelector('[data-row="pc"] .lbl')?.textContent).toBe("คอมพิวเตอร์ <PC>");
    expect(fig.querySelector('[data-row="pc"] .val')?.textContent).toBe("13");
  });

  it("has a legend with totals and a table for screen readers", () => {
    const fig = stackedBars({ title: "ตามประเภท", rows, onPick: vi.fn() });
    expect(fig.querySelector(".legend")?.textContent).toContain("ปกติ 8");
    expect(fig.querySelector(".legend")?.textContent).toContain("ล่ม 2");
    const table = fig.querySelector("table.sr-only")!;
    expect(table.querySelector("caption")?.textContent).toBe("ตามประเภท");
    expect([...table.querySelectorAll("tbody tr")].map((r) => r.textContent)).toContain("สวิตช์2000002");
  });

  it("clicking or pressing Enter on a segment picks row + status; the label picks the row", () => {
    const onPick = vi.fn();
    const fig = stackedBars({ title: "t", rows, onPick });
    document.body.append(fig);
    const seg = fig.querySelector<HTMLElement>('[data-row="pc"] .seg[data-seg="down"]')!;
    seg.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(onPick).toHaveBeenLastCalledWith("pc", "down");
    seg.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(onPick).toHaveBeenCalledTimes(2);
    expect(seg.getAttribute("aria-label")).toBe("คอมพิวเตอร์ <PC> · ล่ม 2");
    fig.querySelector<HTMLElement>('[data-row="pc"] .lbl')!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(onPick).toHaveBeenLastCalledWith("pc", null);
  });

  it("hover shows a tooltip with the share", () => {
    const fig = stackedBars({ title: "t", rows, onPick: vi.fn() });
    document.body.append(fig);
    fig.querySelector('[data-row="pc"] .seg[data-seg="ok"]')!.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
    const tip = fig.querySelector<HTMLElement>(".chart-tip")!;
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toBe("คอมพิวเตอร์ <PC> · ปกติ 6 (46%)");
  });

  it("with nothing monitored, shows plain counts instead of a one-colour status split", () => {
    const none = { ok: 0, warn: 0, down: 0, nodata: 0, maintenance: 0 };
    const onPick = vi.fn();
    const fig = stackedBars({ title: "t", onPick, rows: [
      { key: "ap", label: "Access Point", segs: statusSegs({ ...none, unmonitored: 2 }) },
      { key: "cam", label: "กล้อง", segs: statusSegs({ ...none, unmonitored: 1 }) }] });
    expect(fig.querySelector(".legend")).toBeNull();
    expect(fig.querySelector(".chart-hint")?.textContent).toContain("ยังไม่ได้ตั้ง monitor");
    const seg = fig.querySelector<HTMLElement>('[data-row="cam"] .seg')!;
    expect(seg.classList.contains("cat-a")).toBe(true);
    expect(parseFloat(fig.querySelector<HTMLElement>('[data-row="cam"] .fill')!.style.width)).toBe(50);
    seg.click();
    expect(onPick).toHaveBeenLastCalledWith("cam", null);
  });

  it("sorts biggest first only when asked", () => {
    const r = (key: string, ok: number) => ({ key, label: key, segs: statusSegs({ ...counts, ok, warn: 0, down: 0, maintenance: 0, unmonitored: 0 }) });
    const order = (fig: HTMLElement) => [...fig.querySelectorAll<HTMLElement>("[data-row]")].map((x) => x.dataset["row"]);
    const rows3 = [r("a", 1), r("b", 5), r("c", 3)];
    expect(order(stackedBars({ title: "t", rows: rows3, onPick: vi.fn(), sort: true }))).toEqual(["b", "c", "a"]);
    expect(order(stackedBars({ title: "t", rows: rows3, onPick: vi.fn() }))).toEqual(["a", "b", "c"]);
  });

  it("caps at 8 rows and folds the rest into 'อื่นๆ'", () => {
    const many = Array.from({ length: 11 }, (_, i) => ({ key: "t" + i, label: "t" + i, segs: statusSegs({ ...counts, ok: 11 - i }) }));
    const fig = stackedBars({ title: "t", rows: many, onPick: vi.fn(), max: 8 });
    expect(fig.querySelectorAll("[data-row]").length).toBe(8);
    expect(fig.querySelector('[data-row="__other"] .lbl')?.textContent).toBe("อื่นๆ (4)");
  });
});

describe("donut", () => {
  const segs = [{ key: "true", label: "เป็นทรัพย์สิน", value: 30, cls: "cat-a" }, { key: "false", label: "ไม่เป็นทรัพย์สิน", value: 10, cls: "cat-b" }];

  it("slices follow the values; the middle says the total; legend and table are there", () => {
    const fig = donut({ title: "สถานะทรัพย์สิน", segs, center: "ชิ้น", onPick: vi.fn() });
    const arcs = [...fig.querySelectorAll<SVGCircleElement>("circle[data-seg]")];
    const len = (c: SVGCircleElement) => Number((c.getAttribute("stroke-dasharray") ?? "0").split(" ")[0]);
    expect(len(arcs[0]!) / len(arcs[1]!)).toBeCloseTo(3, 0);
    expect(fig.querySelector(".donut-total")?.textContent).toBe("40");
    expect(fig.querySelector(".legend")?.textContent).toContain("ไม่เป็นทรัพย์สิน 10");
    expect(fig.querySelector("table.sr-only tbody")?.textContent).toContain("75%");
  });

  it("picking a slice reports its key", () => {
    const onPick = vi.fn();
    const fig = donut({ title: "t", segs, center: "ชิ้น", onPick });
    fig.querySelector('circle[data-seg="false"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(onPick).toHaveBeenCalledWith("false");
  });

  it("an empty donut says so", () => {
    const fig = donut({ title: "t", segs: segs.map((s) => ({ ...s, value: 0 })), center: "ชิ้น", onPick: vi.fn() });
    expect(fig.textContent).toContain("ยังไม่มีข้อมูล");
  });
});
