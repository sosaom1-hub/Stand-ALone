import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Column, createDataTable } from "../src/ui/kit/data-table";

interface Row { id: string; name: string; ip: string; life: string }
const ROWS: Row[] = [
  { id: "a", name: "Core <b>", ip: "10.0.0.1", life: "in_use" },
  { id: "b", name: "Edge", ip: "", life: "spare" },
];
const COLS: Column<Row>[] = [
  { key: "name", label: "ชื่อ", sort: "name", cell: (r) => r.name, edit: { kind: "text", value: (r) => r.name } },
  { key: "ip", label: "IP", cell: (r) => r.ip, edit: { kind: "text", value: (r) => r.ip,
    validate: (v) => (v && !/^\d+\.\d+\.\d+\.\d+$/.test(v) ? "IP ไม่ถูกต้อง" : null) } },
  { key: "life", label: "สถานะ", cell: (r) => r.life, edit: { kind: "select", value: (r) => r.life,
    options: [["in_use", "ใช้งาน"], ["spare", "สำรอง"]] } },
  { key: "note", label: "หมายเหตุ", cell: () => "-" },
];

function mount(o: { canEdit?: boolean; defaultHidden?: string[] } = {}) {
  const onSort = vi.fn(), onOpen = vi.fn(), onSelect = vi.fn();
  const onEdit = vi.fn(async () => {});
  const t = createDataTable<Row>({ columns: COLS, storageKey: "t.cols", label: "อุปกรณ์", canEdit: o.canEdit ?? true,
    ...(o.defaultHidden ? { defaultHidden: o.defaultHidden } : {}), onSort, onOpen, onEdit, onSelect });
  document.body.append(t.el);
  t.setRows(ROWS, "name");
  return { t, onSort, onOpen, onEdit, onSelect, el: t.el };
}
const cell = (el: HTMLElement, id: string, key: string) => el.querySelector<HTMLElement>(`tr[data-id="${id}"] td[data-col="${key}"]`)!;
const key = (target: Element, k: string, extra: KeyboardEventInit = {}) =>
  target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...extra }));
const heads = (el: HTMLElement) => [...el.querySelectorAll("thead th[data-col]")].map((x) => x.getAttribute("data-col"));

beforeEach(() => localStorage.clear());
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

describe("data table", () => {
  it("renders rows as text and marks the sorted column", () => {
    const { el } = mount();
    expect(el.querySelectorAll("tbody tr").length).toBe(2);
    expect(cell(el, "a", "name").textContent).toBe("Core <b>");
    expect(cell(el, "a", "name").querySelector("b")).toBeNull();
    expect(el.querySelector("th[data-col=name]")?.getAttribute("aria-sort")).toBe("ascending");
  });

  it("clicking a sortable header asks for that order, again for the reverse", () => {
    const { el, onSort, t } = mount();
    el.querySelector<HTMLButtonElement>("th[data-col=name] button")!.click();
    expect(onSort).toHaveBeenLastCalledWith("-name");
    t.setRows(ROWS, "-name");
    el.querySelector<HTMLButtonElement>("th[data-col=name] button")!.click();
    expect(onSort).toHaveBeenLastCalledWith("name");
    expect(el.querySelector("th[data-col=note] button")).toBeNull(); // not sortable
  });

  it("hides and reorders columns, and remembers it", () => {
    const { t, el } = mount();
    t.setColumnHidden("ip", true);
    t.moveColumn("life", -1);
    expect(heads(el)).toEqual(["name", "life", "note"]);
    document.body.replaceChildren();
    const again = mount();
    expect(heads(again.el)).toEqual(["name", "life", "note"]);
    expect(again.el.querySelector('td[data-col="ip"]')).toBeNull();
  });

  it("starts with the default hidden columns until the user chooses", () => {
    const { t, el } = mount({ defaultHidden: ["ip", "note"] });
    expect(heads(el)).toEqual(["name", "life"]);
    t.setColumnHidden("note", false);
    document.body.replaceChildren();
    expect(heads(mount({ defaultHidden: ["ip", "note"] }).el)).toEqual(["name", "life", "note"]);
  });

  it("selects one row or the whole page", () => {
    const { el, onSelect, t } = mount();
    el.querySelector<HTMLInputElement>('tr[data-id="b"] input[type=checkbox]')!.click();
    expect([...t.selected()]).toEqual(["b"]);
    el.querySelector<HTMLInputElement>("thead input[type=checkbox]")!.click();
    expect([...t.selected()].sort()).toEqual(["a", "b"]);
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it("a click on a row opens it; a double click edits instead", () => {
    vi.useFakeTimers();
    const { el, onOpen } = mount();
    cell(el, "a", "note").click();
    vi.advanceTimersByTime(300);
    expect(onOpen).toHaveBeenCalledWith(ROWS[0]);
    onOpen.mockClear();
    const c = cell(el, "a", "name");
    c.click();
    c.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    vi.advanceTimersByTime(300);
    expect(onOpen).not.toHaveBeenCalled();
    expect(c.querySelector("input")).not.toBeNull();
  });

  it("Enter saves the edit, Esc cancels it", async () => {
    const { el, onEdit } = mount();
    const c = cell(el, "a", "name");
    c.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const input = c.querySelector("input")!;
    input.value = "Core 2";
    key(input, "Enter");
    await Promise.resolve();
    expect(onEdit).toHaveBeenCalledWith(ROWS[0], "name", "Core 2");
    const d = cell(el, "b", "name");
    d.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const i2 = d.querySelector("input")!;
    i2.value = "zzz";
    key(i2, "Escape");
    expect(d.querySelector("input")).toBeNull();
    expect(d.textContent).toBe("Edge");
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it("Enter on a focused cell starts editing; Tab saves and moves to the next editable cell", async () => {
    const { el, onEdit } = mount();
    const c = cell(el, "b", "life");
    c.focus();
    key(c, "Enter");
    const sel = c.querySelector("select")!;
    sel.value = "in_use";
    key(sel, "Tab");
    await Promise.resolve();
    expect(onEdit).toHaveBeenCalledWith(ROWS[1], "life", "in_use");
  });

  it("checks the value before sending", () => {
    const { el, onEdit } = mount();
    const c = cell(el, "a", "ip");
    c.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const input = c.querySelector("input")!;
    input.value = "10.0.0";
    key(input, "Enter");
    expect(onEdit).not.toHaveBeenCalled();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(c.textContent).toContain("IP ไม่ถูกต้อง");
  });

  it("an unchanged value is not sent", () => {
    const { el, onEdit } = mount();
    const c = cell(el, "a", "name");
    c.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    key(c.querySelector("input")!, "Enter");
    expect(onEdit).not.toHaveBeenCalled();
  });

  it("without edit rights the cells are read-only", () => {
    const { el } = mount({ canEdit: false });
    const c = cell(el, "a", "name");
    c.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(c.querySelector("input")).toBeNull();
    expect(c.classList.contains("editable")).toBe(false);
  });

  it("shows a conflict on a row and highlights a new one", () => {
    const { t, el } = mount();
    t.markRow("a", "conflict", [document.createTextNode("มีคนแก้ก่อนคุณ")]);
    const note = el.querySelector('tr[data-note-for="a"]');
    expect(note?.textContent).toContain("มีคนแก้ก่อนคุณ");
    expect(el.querySelector('tr[data-id="a"]')?.classList.contains("conflict")).toBe(true);
    t.markRow("a", null);
    expect(el.querySelector('tr[data-note-for="a"]')).toBeNull();
    t.flash("b");
    expect(el.querySelector('tr[data-id="b"]')?.classList.contains("is-new")).toBe(true);
  });
});
