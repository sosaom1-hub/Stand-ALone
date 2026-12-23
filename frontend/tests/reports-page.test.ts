import { afterEach, describe, expect, it, vi } from "vitest";
import { reportPath } from "../src/api/reports";
import { createReportsPage } from "../src/pages/reports";
import { flush } from "./helpers";

const ok = () => new Response(new Blob(["x"]), { status: 200, headers: { "content-disposition": 'attachment; filename="itops-by_status-20261111-1432.xlsx"' } });
afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

const ADMIN = ["view", "report.export", "db.admin"];
/** the downloads only (the stocktake section loads its own data too, SPEC §21) */
const reportCalls = (m: { mock: { calls: unknown[][] } }) => m.mock.calls.map((c) => String(c[0])).filter((u) => u.includes("/reports/"));

function mount(fetchImpl: (url: string) => Promise<Response>, permissions: string[] = ["view", "report.export"]) {
  const fetchMock = vi.fn(fetchImpl);
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:x"), revokeObjectURL: vi.fn() }));
  const page = createReportsPage({ onClose: vi.fn(), user: { permissions } });
  document.body.append(page.el);
  return { el: page.el, fetchMock };
}
const card = (el: HTMLElement, k: string) => el.querySelector<HTMLElement>(`[data-report="${k}"]`)!;
/** pick Excel/CSV on a card, then press its one download button */
function download(el: HTMLElement, k: string, fmt?: "xlsx" | "csv") {
  if (fmt) card(el, k).querySelector<HTMLButtonElement>(`[data-format=${fmt}]`)!.click();
  card(el, k).querySelector<HTMLButtonElement>("[data-act=download]")!.click();
}

describe("report paths", () => {
  it("carry the format and only the filters that are set", () => {
    expect(reportPath("assets", "xlsx", { type: "pc", is_asset: "", q: " a ", cols: ["name", "ip_address"] }))
      .toBe("/reports/assets?format=xlsx&type=pc&q=a&cols=name%2Cip_address");
  });
});

describe("reports page", () => {
  it("groups the seven reports; each has its own colour, one download button, and Excel / CSV / PDF", () => {
    const { el } = mount(async () => ok());
    const groups = [...el.querySelectorAll<HTMLElement>("[data-group]")].map((g) =>
      [g.dataset["group"], [...g.querySelectorAll<HTMLElement>("[data-report]")].map((c) => c.dataset["report"])]);
    expect(groups).toEqual([
      ["register", ["assets", "by_location", "by_status"]],
      ["watch", ["warranty", "not_asset"]],
      ["history", ["changes", "alerts"]],
      ["software", ["software_all", "software_register", "software_by_asset", "software_by_department", "software_expiry",
        "software_cost", "software_compliance", "software_changes"]], // SPEC §36.4
      ["telecom", ["telecom_cost"]], // SPEC §47
      ["clients", ["client_security"]], // SPEC §52.2
    ]);
    const tones = [...el.querySelectorAll<HTMLElement>("[data-group]:not([data-group=software]):not([data-group=telecom]):not([data-group=clients]) [data-report]")].map((c) => c.dataset["tone"]);
    expect(new Set(tones).size).toBe(7);
    expect(card(el, "by_status").querySelectorAll("[data-act=download]").length).toBe(1);
    expect([...card(el, "by_status").querySelectorAll<HTMLElement>("[data-format]")].map((b) => b.dataset["format"]))
      .toEqual(["xlsx", "csv", "pdf"]);
    expect(card(el, "by_status").querySelector("[data-format=pdf]")?.textContent).toBe("PDF");
    expect(el.textContent).not.toContain("WeasyPrint"); // nothing left to explain
    expect(el.querySelector('[data-report="full"] [data-format]')).toBeNull(); // the whole database: Excel only
    expect([...card(el, "software_all").querySelectorAll<HTMLElement>("[data-format]")].map((b) => b.dataset["format"])).toEqual(["xlsx"]);
  });

  it("downloads with the chosen format and options", async () => {
    const { el, fetchMock } = mount(async () => ok());
    (card(el, "warranty").querySelector("[name=days]") as HTMLSelectElement).value = "30";
    download(el, "warranty", "csv");
    await flush();
    expect(reportCalls(fetchMock)[0]).toBe("/api/v1/reports/warranty?format=csv&days=30");
    const ch = card(el, "changes");
    (ch.querySelector("[name=date_from]") as HTMLInputElement).value = "2026-11-01";
    (ch.querySelector("[name=date_to]") as HTMLInputElement).value = "2026-11-11";
    download(el, "changes");
    await flush();
    expect(reportCalls(fetchMock)[1]).toBe("/api/v1/reports/changes?format=xlsx&date_from=2026-11-01&date_to=2026-11-11");
  });

  it("date presets fill the range ending today", async () => {
    const { el, fetchMock } = mount(async () => ok());
    const ch = card(el, "alerts");
    ch.querySelector<HTMLButtonElement>("[data-preset='30']")!.click();
    const from = (ch.querySelector("[name=date_from]") as HTMLInputElement).value;
    const to = (ch.querySelector("[name=date_to]") as HTMLInputElement).value;
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    expect(days).toBe(29); // 30 days including today
    expect(ch.querySelector("[data-preset='30']")?.getAttribute("aria-pressed")).toBe("true");
    download(el, "alerts");
    await flush();
    expect(reportCalls(fetchMock)[0]).toContain(`date_from=${from}&date_to=${to}`);
  });

  it("shows the server's reason when a report can't be made", async () => {
    const { el } = mount(async () => new Response(JSON.stringify({ error: { code: "TOO_MANY_ROWS", message: "เกิน 5,000 แถว — กรุณากรองเพิ่ม" } }),
      { status: 422, headers: { "content-type": "application/json" } }));
    download(el, "assets");
    await flush();
    expect(card(el, "assets").querySelector("[role=alert]")?.textContent).toContain("กรุณากรองเพิ่ม");
  });

  it("Admin gets the whole database as one Excel file: every asset and every log", async () => {
    const { el, fetchMock } = mount(async () => ok(), ADMIN);
    const full = card(el, "full");
    expect(full.closest("[data-group]")).toBeNull(); // its own banner below the groups
    expect(full.textContent).toContain("ประวัติ");
    expect(full.querySelector("[data-format=csv]")).toBeNull(); // many sheets: Excel only
    full.querySelector<HTMLButtonElement>("[data-act=download]")!.click();
    await flush();
    expect(reportCalls(fetchMock)[0]).toBe("/api/v1/reports/full?format=xlsx");
    expect(full.querySelector(".rp-done")?.textContent).toContain("ดาวน์โหลด");
  });

  it("others see the full export locked, with who can do it", () => {
    const { el } = mount(async () => ok());
    const full = card(el, "full");
    expect(full.querySelector("[data-act=download]")).toBeNull();
    expect(full.textContent).toContain("Admin");
  });
});

describe("reports page tabs (Q19)", () => {
  const json = async () => new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
  afterEach(() => history.replaceState(null, "", "/reports"));

  it("opens on the exports, the only tab", () => {
    history.replaceState(null, "", "/reports");
    const { el } = mount(json);
    const tabs = [...el.querySelectorAll<HTMLElement>("[role=tab]")];
    expect(tabs.map((t) => t.dataset["tab"])).toEqual(["export"]);
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");
    expect(el.querySelector("[data-report=assets]")).not.toBeNull();
  });

  it("has no Software License card any more: licences live on /software (§35, q-ux-quick)", () => {
    history.replaceState(null, "", "/reports");
    const { el } = mount(json);
    expect(el.querySelector("a.rp-out")).toBeNull();
    expect(el.textContent).not.toContain("Software License");
  });
});
