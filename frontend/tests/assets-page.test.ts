import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetRow } from "../src/api/assets";
import type { User } from "../src/api/auth";
import { EMPTY, apiQuery } from "../src/lib/table-query";
import { PAGE_SIZE, createAssetsPage, ipError } from "../src/pages/assets";
import { PERMS, type Route, flush, server } from "./helpers";

const user = (role: string): User => ({ id: "u1", username: "u", display_name: "U", email: null, role: role as User["role"],
  is_active: true, must_change_password: false, last_login_at: null, permissions: PERMS[role] ?? [] });
const row = (o: Partial<AssetRow>): AssetRow => ({
  id: "a1", name: "Core Switch", type_code: "switch", asset_code: "IT2566-01-0001", vendor: "Cisco", model: "C9200",
  lifecycle: "in_use", ip_address: "10.0.0.1", serial_no: "SN1", service_tag: null, hostname: null, mac_address: null,
  os_firmware: null, custodian: null, purchase_date: null, warranty_end: null, purchase_price: null, notes: null,
  invoice_no: null, invoice_date: null,
  deleted_at: null, delete_reason: null, version: 3, created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-02T00:00:00Z",
  created_by: null, updated_by: null, is_asset: true, created_by_name: null, updated_by_name: "สมชาย",
  department_id: null, department_name: null, floor_id: "f1", floor_name: "ชั้น 1", room_id: "r1", room_name: "ห้องระบบไฟ",
  start_floor: null, status: "ok", comment_count: 2, ...o,
});
const A = row({});
const B = row({ id: "a2", name: "PC บัญชี", type_code: "pc", ip_address: null, floor_id: null, floor_name: null, room_id: null,
  room_name: null, start_floor: 3, status: null, comment_count: 0, version: 1 });
const BASE: Route[] = [
  ["GET", "/asset-types", 200, [{ code: "switch", name_th: "สวิตช์", color: "#0ea5e9", is_active: true },
    { code: "pc", name_th: "คอมพิวเตอร์", color: "#64748b", is_active: true }]],
  ["GET", "/buildings", 200, [{ id: "b1", code: "HQ", name: "HQ", floors: [{ id: "f1", level: 1, name: "ชั้น 1" }, { id: "f3", level: 3, name: "ชั้น 3" }] }]],
  ["GET", "/departments", 200, [{ id: "d1", code: "ACC", name: "บัญชี" }]],
];
const list = (q: string, items: AssetRow[], total = items.length): Route =>
  ["GET", "/assets?" + q, 200, { items, total, page: 1, page_size: PAGE_SIZE }];
const Q0 = apiQuery(EMPTY, PAGE_SIZE);
// every field of the asset, in reading order (user, 2026-11-12: "แสดงข้อมูลโดยละเอียดทั้งหมด")
const COLS = "status,asset_code,name,type,vendor,model,serial_no,service_tag,hostname,ip_address,mac_address,os_firmware,location," +
  "is_asset,lifecycle,department,custodian,purchase_date,purchase_price,invoice_no,invoice_date,warranty_end,notes,comments,created,updated";

// q-assets-page: the table opens with a few columns; most tests here read the others, so they start with all of them
const KEY = "itops.table.assets.v2.u1";
async function mount(routes: Route[] = [], role = "it_support", search = "", all = true) {
  if (all) localStorage.setItem(KEY, JSON.stringify({ hidden: [] }));
  history.replaceState(null, "", "/assets" + search);
  const calls = server([...BASE, list(Q0, [A, B]), ...routes]);
  const onShowOnFloor = vi.fn();
  const page = createAssetsPage({ user: user(role), onClose: vi.fn(), onShowOnFloor });
  document.body.append(page.el);
  await page.refresh();
  await flush();
  return { page, calls, el: page.el, onShowOnFloor };
}
const rowEl = (el: HTMLElement, id: string) => el.querySelector<HTMLElement>(`tr[data-id="${id}"]`)!;
const cell = (el: HTMLElement, id: string, col: string) => rowEl(el, id).querySelector<HTMLElement>(`td[data-col="${col}"]`)!;
function edit(el: HTMLElement, id: string, col: string, value: string) {
  const c = cell(el, id, col);
  c.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  const input = c.querySelector<HTMLInputElement | HTMLSelectElement>("input, select")!;
  input.value = value;
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
}

beforeEach(() => localStorage.clear());
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); document.body.replaceChildren(); history.replaceState(null, "", "/"); });

describe("columns", () => {
  const DEFAULT = "status,asset_code,name,type,ip_address,location,custodian,updated";
  const heads = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>("thead th[data-col]")].map((t) => t.dataset["col"]).join(",");
  it("opens with the important columns only", async () => {
    const { el } = await mount([], "it_support", "", false);
    expect(heads(el)).toBe(DEFAULT);
    expect([...el.querySelectorAll(".k-cols summary")].map((x) => x.textContent)).toContain("เลือกคอลัมน์");
  });
  it("'เลือกคอลัมน์' shows a hidden column, and each user keeps their own choice", async () => {
    const { el } = await mount([], "it_support", "", false);
    const box = el.querySelector<HTMLInputElement>('.k-cols li[data-col="vendor"] input')!;
    expect(box.checked).toBe(false);
    box.checked = true;
    box.dispatchEvent(new Event("change"));
    expect(heads(el)).toContain("vendor");
    expect(JSON.parse(localStorage.getItem(KEY)!).hidden).not.toContain("vendor");
    expect(localStorage.getItem("itops.table.assets.v2.u2")).toBeNull();
    document.body.replaceChildren();
    const again = await mount([], "it_support", "", false);
    expect(heads(again.el)).toContain("vendor");
  });
  it("each cell carries its column's name, for the phone's cards", async () => {
    const { el } = await mount([], "it_support", "", false);
    expect(cell(el, "a1", "custodian").dataset["label"]).toBe("ผู้ดูแล");
  });
});

describe("assets page", () => {
  it("shows every field of the asset, tax invoice reference and date included", async () => {
    const full = row({ id: "a5", service_tag: "ST-9", hostname: "core-sw", mac_address: "aa:bb:cc:dd:ee:01", os_firmware: "IOS 17",
      purchase_date: "2023-10-30", purchase_price: "45000.00", invoice_no: "INV-2566/0042", invoice_date: "2023-10-30",
      notes: "ตู้ชั้น 1", created_by_name: "สมชาย", created_at: "2026-11-01T03:00:00Z" });
    const { el } = await mount([list(Q0, [full])]);
    const heads = [...el.querySelectorAll<HTMLElement>("thead th[data-col]")].map((t) => t.dataset["col"]);
    expect(heads.join(",")).toBe(COLS);
    const text = (col: string) => cell(el, "a5", col).textContent;
    expect([text("service_tag"), text("hostname"), text("mac_address"), text("os_firmware")]).toEqual(["ST-9", "core-sw", "aa:bb:cc:dd:ee:01", "IOS 17"]);
    expect(text("invoice_no")).toBe("INV-2566/0042");
    expect(text("invoice_date")).toBe("30 ต.ค. 2566"); // Thai date, Buddhist year
    expect(text("purchase_date")).toBe("30 ต.ค. 2566");
    expect(text("purchase_price")).toBe("45,000.00");
    expect(text("notes")).toBe("ตู้ชั้น 1");
    expect(text("created")).toContain("สมชาย");
    expect(el.querySelector('thead th[data-col="invoice_no"]')?.textContent).toContain("อ้างอิงใบกำกับภาษี");
    expect(el.querySelector('thead th[data-col="invoice_date"]')?.textContent).toContain("วันที่ใบกำกับภาษี");
  });

  it("the tax invoice reference and date are edited in place", async () => {
    const { el, calls } = await mount([["PATCH", "/assets/a1", 200, { ...A, invoice_no: "INV-1", version: 4 }],
      ["PATCH", "/assets/a2", 200, { ...B, invoice_date: "2024-01-05", version: 2 }]]);
    edit(el, "a1", "invoice_no", "INV-1");
    await flush(4);
    edit(el, "a2", "invoice_date", "2024-01-05");
    await flush(4);
    const bodies = calls.filter((c) => c.method === "PATCH").map((c) => c.body);
    expect(bodies).toEqual([{ version: 3, invoice_no: "INV-1" }, { version: 1, invoice_date: "2024-01-05" }]);
  });

  it("status, asset flag and use are coloured pills, one colour per value", async () => {
    const C = row({ id: "a3", is_asset: false, lifecycle: "in_repair", status: "down" });
    const D = row({ id: "a4", lifecycle: "disposed", status: "warn" });
    const { el } = await mount([list(Q0, [A, B, C, D])]);
    const pill = (id: string, col: string) => {
      const p = cell(el, id, col).querySelector<HTMLElement>(".pill");
      return [p?.dataset["tone"], p?.textContent];
    };
    expect(pill("a1", "status")).toEqual(["ok", "ปกติ"]);
    expect(pill("a3", "status")).toEqual(["down", "ล่ม"]);
    expect(pill("a4", "status")).toEqual(["warn", "ช้า/เตือน"]);
    expect(pill("a2", "status")).toEqual(["none", "ยังไม่ตั้ง monitor"]); // not monitored: words, not a lone dash
    expect(cell(el, "a2", "status").querySelector(".pill-dot")).toBeNull();
    expect(pill("a1", "is_asset")).toEqual(["asset", "เป็นทรัพย์สิน"]);
    expect(pill("a3", "is_asset")).toEqual(["not-asset", "ไม่เป็นทรัพย์สิน"]);
    expect(pill("a1", "lifecycle")).toEqual(["ok", "ใช้งาน"]);
    expect(pill("a3", "lifecycle")).toEqual(["warn", "ส่งซ่อม"]);
    expect(pill("a4", "lifecycle")).toEqual(["down", "จำหน่ายแล้ว"]);
  });

  it("lists rows with status, location and waiting items", async () => {
    const { el } = await mount();
    expect(el.querySelector("h2")?.textContent).toBe("ทะเบียนทรัพย์สิน"); // UX.29: the page carries the menu's name
    expect(el.querySelector(".count")?.textContent).toContain("2");
    expect(cell(el, "a1", "status").textContent).toContain("ปกติ");
    expect(cell(el, "a1", "location").textContent).toContain("ชั้น 1 · ห้องระบบไฟ");
    expect(cell(el, "a2", "location").textContent).toContain("รอจัดวาง · ชั้น 3");
    expect(cell(el, "a1", "type").textContent).toBe("สวิตช์");
  });

  it("reads filters from the link and shows them as chips", async () => {
    const f = { ...EMPTY, type: "switch", is_asset: "false" };
    const { el, calls } = await mount([list(apiQuery(f, PAGE_SIZE), [A])], "it_support", "?type=switch&is_asset=false");
    expect(calls.some((c) => c.path === "/assets?" + apiQuery(f, PAGE_SIZE))).toBe(true);
    const chips = [...el.querySelectorAll(".fchip")].map((c) => c.textContent);
    expect(chips).toEqual(["ประเภท: สวิตช์", "สถานะทรัพย์สิน: ไม่เป็นทรัพย์สิน"]);
    el.querySelector<HTMLButtonElement>('.fchip[data-filter="type"] button')!.click();
    await flush();
    expect(location.search).toBe("?is_asset=false");
  });

  it("picks several statuses and floors at once (q-asset-multi-filter)", async () => {
    const f = { ...EMPTY, status: "down,warn", floor: "f1,f3" };
    const { el, calls } = await mount([list(apiQuery(f, PAGE_SIZE), [A])], "it_support", "?status=down,warn&floor=f1,f3");
    expect(calls.some((c) => c.path === "/assets?" + apiQuery(f, PAGE_SIZE))).toBe(true);
    const chips = [...el.querySelectorAll(".fchip")].map((c) => c.textContent);
    expect(chips).toEqual(["ชั้น: ชั้น 1, ชั้น 3", "สถานะ: ล่ม, ช้า/เตือน"]);
    const box = (name: string, v: string) => el.querySelector<HTMLInputElement>(`.k-multi[data-name="${name}"] input[value="${v}"]`)!;
    expect([box("status", "down").checked, box("status", "ok").checked, box("floor", "f3").checked]).toEqual([true, false, true]);
    box("status", "ok").click();
    await flush();
    expect(new URLSearchParams(location.search).get("status")).toBe("ok,warn,down"); // in the list's order
  });

  it("search waits 200ms after typing, then updates the URL", async () => {
    const { el, calls } = await mount([list(apiQuery({ ...EMPTY, q: "core" }, PAGE_SIZE), [A])]);
    vi.useFakeTimers();
    const q = el.querySelector<HTMLInputElement>("#assets-q")!;
    q.value = "co"; q.dispatchEvent(new Event("input"));
    q.value = "core"; q.dispatchEvent(new Event("input"));
    vi.advanceTimersByTime(199);
    expect(calls.filter((c) => c.path.includes("q=")).length).toBe(0);
    vi.advanceTimersByTime(1);
    vi.useRealTimers();
    await flush();
    expect(calls.filter((c) => c.path.includes("q=")).map((c) => c.path)).toEqual(["/assets?" + apiQuery({ ...EMPTY, q: "core" }, PAGE_SIZE)]);
    expect(location.search).toBe("?q=core");
  });

  it("edits a cell in place with the row's version", async () => {
    const { el, calls } = await mount([["PATCH", "/assets/a1", 200, { ...A, name: "Core 2", version: 4 }]]);
    edit(el, "a1", "name", "Core 2");
    await flush();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ version: 3, name: "Core 2" });
    expect(cell(el, "a1", "name").textContent).toBe("Core 2");
  });

  it("is_asset edits send a boolean; a bad IP is never sent", async () => {
    const { el, calls } = await mount([["PATCH", "/assets/a1", 200, { ...A, is_asset: false, version: 4 }]]);
    edit(el, "a1", "is_asset", "false");
    await flush();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ version: 3, is_asset: false });
    edit(el, "a1", "ip_address", "10.0.0.300");
    expect(calls.filter((c) => c.method === "PATCH").length).toBe(1);
  });

  it("on a conflict it shows the latest value and lets you keep yours", async () => {
    const current = { ...A, name: "ชื่อจากอีกคน", version: 5 };
    const { el, calls } = await mount([
      ["PATCH", "/assets/a1", 409, { error: { code: "VERSION_CONFLICT", message: "x", details: { current } } }],
    ]);
    edit(el, "a1", "name", "ของฉัน");
    await flush();
    const note = el.querySelector('tr[data-note-for="a1"]')!;
    expect(note.textContent).toContain("มีคนแก้ก่อนคุณ");
    expect(note.textContent).toContain("ชื่อจากอีกคน");
    server([...BASE, list(Q0, [A, B]), ["PATCH", "/assets/a1", 200, { ...current, name: "ของฉัน", version: 6 }]]);
    note.querySelector<HTMLButtonElement>("[data-act=mine]")!.click();
    await flush();
    const fetchMock = vi.mocked(fetch);
    const last = fetchMock.mock.calls.at(-1);
    expect(JSON.parse(String(last?.[1]?.body))).toEqual({ version: 5, name: "ของฉัน" });
    expect(el.querySelector('tr[data-note-for="a1"]')).toBeNull();
    expect(calls.length).toBeGreaterThan(0);
  });

  it("bulk-changes the selected rows in one request", async () => {
    const { el, calls } = await mount([["PATCH", "/assets/bulk", 200, { items: [] }]]);
    for (const id of ["a1", "a2"]) rowEl(el, id).querySelector<HTMLInputElement>("td.sel input")!.click();
    const bar = el.querySelector<HTMLElement>(".bulk-bar")!;
    expect(bar.hidden).toBe(false);
    expect(bar.textContent).toContain("เลือก 2 รายการ");
    const sels = bar.querySelectorAll("select");
    sels[1]!.value = "spare";
    el.querySelector<HTMLButtonElement>("#bulk-apply")!.click();
    await flush();
    expect(calls.find((c) => c.path === "/assets/bulk")?.body).toEqual({
      items: [{ id: "a1", version: 3 }, { id: "a2", version: 1 }], set: { lifecycle: "spare" } });
  });

  it("adds an asset waiting on a floor and highlights the new row", async () => {
    const created = row({ id: "n1", name: "จอใหม่", type_code: "pc", version: 1 });
    const { el, calls } = await mount([["POST", "/assets", 201, created], list(Q0, [created, A, B], 3)]);
    el.querySelector<HTMLButtonElement>("#asset-add")!.click();
    const form = el.querySelector<HTMLFormElement>("#asset-add-form")!;
    expect(el.querySelector<HTMLElement>(".add-panel")!.hidden).toBe(false);
    (form.querySelector("[name=type_code]") as HTMLSelectElement).value = "pc";
    (form.querySelector("[name=name]") as HTMLInputElement).value = "จอใหม่";
    (form.querySelector("[name=start_floor_id]") as HTMLSelectElement).value = "f3";
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush(6);
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ type_code: "pc", name: "จอใหม่", is_asset: true, start_floor_id: "f3" });
    expect(rowEl(el, "n1").classList.contains("is-new")).toBe(true);
    expect(el.querySelector<HTMLElement>(".add-panel")!.hidden).toBe(true);
  });

  it("UX.46: an empty add form says what is missing in Thai under the field, not the browser bubble", async () => {
    const { el, calls } = await mount([]);
    el.querySelector<HTMLButtonElement>("#asset-add")!.click();
    const form = el.querySelector<HTMLFormElement>("#asset-add-form")!;
    expect(form.noValidate).toBe(true);
    const labels = [...form.querySelectorAll("label")].filter((l) => l.querySelector(".k-req")).map((l) => l.firstChild?.textContent);
    expect(labels).toEqual(["ประเภท", "ชื่อ"]);
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush(4);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    const errs = [...form.querySelectorAll<HTMLElement>(".k-error:not([hidden])")].map((e) => e.textContent);
    expect(errs).toEqual(["ต้องเลือกประเภท", "ต้องระบุชื่อ"]);
    expect(document.activeElement?.getAttribute("name")).toBe("type_code");
  });

  it("a site page shows only that site's devices, keeps the site out of its address, and adds devices to it", async () => {
    history.replaceState(null, "", "/sites/RY01");
    const SQ = apiQuery({ ...EMPTY, site: "s2" }, PAGE_SIZE);
    const created = row({ id: "n2", name: "NB ไซต์", type_code: "pc", version: 1 });
    const calls = server([...BASE, list(SQ, [B]), ["POST", "/assets", 201, created], list(SQ, [created, B], 2),
      ["GET", "/sites", 200, [{ id: "s1", name: "สำนักงานใหญ่" }, { id: "s2", name: "ไซต์ระยอง" }]]]);
    const page = createAssetsPage({ user: user("it_support"), onClose: vi.fn(), onShowOnFloor: vi.fn(), site: "s2",
      prelude: { el: document.createElement("div"), labelledBy: "x", path: "/sites/RY01" } });
    document.body.append(page.el);
    await page.refresh();
    await flush();
    expect(calls.some((c) => c.path === "/assets?" + SQ)).toBe(true);
    expect(location.pathname + location.search).toBe("/sites/RY01");
    expect(page.el.querySelector('[data-filter="site"]')).toBeNull(); // no chip to take the site off
    page.el.querySelector<HTMLButtonElement>("#asset-add")!.click();
    const form = page.el.querySelector<HTMLFormElement>("#asset-add-form")!;
    (form.querySelector("[name=type_code]") as HTMLSelectElement).value = "pc";
    (form.querySelector("[name=name]") as HTMLInputElement).value = "NB ไซต์";
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush(6);
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ type_code: "pc", name: "NB ไซต์", is_asset: true, site_id: "s2" });
    page.setFilters({ type: "pc" });
    expect(page.filters().site).toBe("s2");
  });

  it("'ดูบนผัง' goes to the floor; operators get read-only cells and no add button", async () => {
    const { el, onShowOnFloor } = await mount([], "it_operator");
    cell(el, "a1", "location").querySelector<HTMLButtonElement>("[data-act=show]")!.click();
    expect(onShowOnFloor).toHaveBeenCalledWith(1, "a1");
    cell(el, "a2", "location").querySelector<HTMLButtonElement>("[data-act=show]")!.click();
    expect(onShowOnFloor).toHaveBeenLastCalledWith(3, null);
    expect(el.querySelector("#asset-add")).toBeNull();
    expect(el.querySelector("td.editable")).toBeNull();
    expect(el.querySelector("#bulk-apply")).toBeNull();
  });

  it("shows an empty state that offers to clear the filters", async () => {
    const f = { ...EMPTY, type: "pc" };
    const { el } = await mount([list(apiQuery(f, PAGE_SIZE), [])], "it_support", "?type=pc");
    expect(el.textContent).toContain("ไม่พบอุปกรณ์ที่ตรงกับตัวกรอง");
  });
});

describe("export", () => {
  it("'ส่งออก' sends the table's filters and visible columns; selected rows send their ids", async () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:x"), revokeObjectURL: vi.fn() }));
    const f = { ...EMPTY, type: "switch" };
    const { el, calls } = await mount([list(apiQuery(f, PAGE_SIZE), [A]),
      ["GET", "/reports/assets?format=xlsx&cols=" + encodeURIComponent(COLS) + "&type=switch&sort=name", 200, {}],
      ["GET", "/reports/assets?format=xlsx&cols=" + encodeURIComponent(COLS) + "&ids=a1", 200, {}]], "it_support", "?type=switch");
    el.querySelector<HTMLButtonElement>("#assets-export")!.click();
    await flush();
    expect(calls.some((c) => c.path === "/reports/assets?format=xlsx&cols=" + encodeURIComponent(COLS) + "&type=switch&sort=name")).toBe(true);
    rowEl(el, "a1").querySelector<HTMLInputElement>("td.sel input")!.click();
    el.querySelector<HTMLButtonElement>("#bulk-export")!.click();
    await flush();
    expect(calls.some((c) => c.path === "/reports/assets?format=xlsx&cols=" + encodeURIComponent(COLS) + "&ids=a1")).toBe(true);
  });
});

describe("QR labels (Task 17)", () => {
  it("editors print QR labels for the selected rows as one PDF; viewers get no button", async () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:x"), revokeObjectURL: vi.fn() }));
    const { el, calls } = await mount([["GET", "/labels?ids=a1%2Ca2", 200, {}]]);
    rowEl(el, "a1").querySelector<HTMLInputElement>("td.sel input")!.click();
    rowEl(el, "a2").querySelector<HTMLInputElement>("td.sel input")!.click();
    const b = el.querySelector<HTMLButtonElement>("#bulk-labels")!;
    expect(b.textContent).toContain("พิมพ์ป้าย QR");
    b.click();
    await flush();
    expect(calls.some((c) => c.path === "/labels?ids=a1%2Ca2")).toBe(true);
    document.body.replaceChildren();
    const viewer = await mount([], "it_operator");
    expect(viewer.el.querySelector("#bulk-labels")).toBeNull();
  });
});

describe("helpers", () => {
  it("checks IP addresses", () => {
    expect(ipError("")).toBeNull();
    expect(ipError("192.168.1.10")).toBeNull();
    expect(ipError("fe80::1")).toBeNull();
    expect(ipError("192.168.1.300")).not.toBeNull();
    expect(ipError("abc")).not.toBeNull();
  });


});
