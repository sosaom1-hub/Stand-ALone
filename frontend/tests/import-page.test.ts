import { afterEach, describe, expect, it, vi } from "vitest";
import { setCsrfToken } from "../src/api/client";
import { createImportPage } from "../src/pages/import";
import { flush, server } from "./helpers";

afterEach(() => { vi.unstubAllGlobals(); setCsrfToken(null); document.body.replaceChildren(); });

const item = (key: string, action: string, o: Record<string, unknown> = {}) => ({
  key, name: "เครื่อง " + key, type_code: "pc", is_asset: true, lifecycle: "in_use", site: "hq", store: false,
  start_floor: null, source: [{ sheet: "PC", row: 5 }], review: [], followups: [], action, diffs: [], ...o });
const JOB = {
  id: "j1", filename: "FM-IT-01-01.xlsx", sha256: "a".repeat(64), size_bytes: 1000, status: "dry_run",
  created_at: "2026-11-11T03:00:00Z", committed_at: null, result: null,
  summary: [{ sheet: "USER Matrix", rows: 4, create: 2, merged: 0, skipped_offsite: 1, skipped: 1, review: 1, errors: 0 }],
  totals: { create: 2, review: 2, exists: 1, skipped_offsite: 1, skipped: 1, errors: 0 },
  items: [item("A1", "create"), item("A2", "create", { store: true, type_code: "other" }),
    item("R1", "review", { review: ["ไม่แน่ใจว่าอยู่สำนักงานใหญ่ (<b>ว่าง</b>)"] }),
    item("R2", "review", { review: ["ไม่มี Serial — รวมซ้ำไม่ได้"] }),
    item("E1", "exists", { diffs: [{ field: "hostname", system: "NEW", file: "OLD" }] })],
  conflicts: [{ key: "A1", field: "hostname", kept: "CON-01", other: "OLD", kept_from: "USER Matrix", other_from: "PC" }],
  issues: [{ sheet: "Devices", row: 9, field: "type", value: "Lens", reason: "x", level: "warn", key: "L1" }],
};
const file = () => new File([new Uint8Array([80, 75, 3, 4])], "FM-IT-01-01.xlsx",
  { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });

async function upload(routes: Parameters<typeof server>[0]) {
  const calls = server([["POST", "/import/assets?dry_run=true", 201, JOB], ...routes]);
  const page = createImportPage({ onClose: vi.fn() });
  document.body.append(page.el);
  const input = page.el.querySelector<HTMLInputElement>("#import-file")!;
  Object.defineProperty(input, "files", { value: [file()] });
  input.dispatchEvent(new Event("change"));
  await flush(5);
  return { page, calls, el: page.el };
}

describe("import page (DI.3)", () => {
  it("uploads for a dry-run and shows totals, sheets, review list and the report link", async () => {
    const { el, calls } = await upload([]);
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.headers.get("X-Filename")).toBe("FM-IT-01-01.xlsx");
    expect(el.querySelector("[data-total=create]")?.textContent).toContain("2");
    expect(el.querySelector("[data-total=review]")?.textContent).toContain("2");
    expect(el.querySelector("[data-total=exists]")?.textContent).toContain("1");
    expect(el.textContent).toContain("USER Matrix");
    expect(el.querySelectorAll("tr[data-key]").length).toBe(2);
    expect(el.querySelector("tr[data-key=R1]")?.textContent).toContain("(<b>ว่าง</b>)"); // text, not markup
    expect(el.querySelector("tr[data-key=R1] b")).toBeNull();
    expect(el.querySelector<HTMLAnchorElement>("#import-report")?.getAttribute("href")).toBe("/api/v1/import/j1?format=xlsx");
    expect(el.querySelector("details.conflicts summary")?.textContent).toContain("1");
    expect(el.querySelector("details.exists")?.textContent).toContain("NEW");
  });

  it("commits only after a confirm click, with the review items that were ticked", async () => {
    const done = { ...JOB, status: "committed", committed_at: "2026-11-11T03:05:00Z",
      result: { created: 3, skipped_existing: 1, skipped_review: 1, backup: "pre-import-x.dump" } };
    const { el, calls } = await upload([["POST", "/import/j1/commit", 200, done]]);
    el.querySelector<HTMLInputElement>("tr[data-key=R2] input[type=checkbox]")!.click();
    const go = el.querySelector<HTMLButtonElement>("#import-commit")!;
    expect(go.textContent).toContain("3"); // 2 to create + 1 ticked
    go.click();
    expect(calls.some((c) => c.path === "/import/j1/commit")).toBe(false);
    expect(el.querySelector("#import-commit")?.textContent).toContain("ยืนยัน");
    el.querySelector<HTMLButtonElement>("#import-commit")!.click();
    await flush(5);
    expect(calls.find((c) => c.path === "/import/j1/commit")?.body).toEqual({ include: ["R2"] });
    const result = el.querySelector(".import-result");
    expect(result?.textContent).toContain("3");
    expect(result?.textContent).toContain("pre-import-x.dump");
    expect(el.querySelector("#import-commit")).toBeNull();
  });

  it("shows the server's refusal", async () => {
    const calls = server([["POST", "/import/assets?dry_run=true", 409,
      { error: { code: "ALREADY_IMPORTED", message: "ไฟล์นี้นำเข้าไปแล้ว" } }]]);
    const page = createImportPage({ onClose: vi.fn() });
    const input = page.el.querySelector<HTMLInputElement>("#import-file")!;
    Object.defineProperty(input, "files", { value: [file()] });
    input.dispatchEvent(new Event("change"));
    await flush(5);
    expect(calls.length).toBe(1);
    expect(page.el.querySelector("[role=alert]")?.textContent).toContain("นำเข้าไปแล้ว");
  });
});

describe("import page: getting started", () => {
  it("offers the demo and blank workbooks, a step strip and a tabbed guide before any upload", () => {
    const page = createImportPage({ onClose: vi.fn() });
    document.body.append(page.el);
    const el = page.el;
    expect(el.querySelector<HTMLAnchorElement>("#import-demo")?.getAttribute("href")).toBe("/api/v1/import/template");
    expect(el.querySelector<HTMLAnchorElement>("#import-blank")?.getAttribute("href")).toBe("/api/v1/import/template?kind=blank");
    expect(el.querySelector(".imp-step[aria-current=step]")?.getAttribute("data-step")).toBe("1");
    expect(el.querySelector<HTMLElement>("#import-start")?.hidden).toBe(false);
    expect(el.querySelector("#import-help")?.hasAttribute("hidden")).toBe(true);
    expect(el.querySelector(".imp-gbody")?.textContent).toContain("Printer(FUJIFILM)");
    el.querySelector<HTMLButtonElement>("#imp-tab-faq")!.click();
    expect(el.querySelectorAll(".imp-faq details").length).toBeGreaterThan(3);
  });

  it("moves to step 3 after a dry-run and folds the guide behind a toggle", async () => {
    const { el } = await upload([]);
    expect(el.querySelector(".imp-step[aria-current=step]")?.getAttribute("data-step")).toBe("3");
    expect(el.querySelector<HTMLElement>("#import-start")?.hidden).toBe(true);
    el.querySelector<HTMLButtonElement>("#import-help")!.click();
    expect(el.querySelector<HTMLElement>("#import-start")?.hidden).toBe(false);
    expect(el.querySelector(".imp-demo")).toBeNull();
  });

  it("explains a demo file and won't let it be committed", async () => {
    const demo = { ...JOB, items: [item("DEMO-PC001", "create"), ...JOB.items] };
    const calls = server([["POST", "/import/assets?dry_run=true", 201, demo]]);
    const page = createImportPage({ onClose: vi.fn() });
    document.body.append(page.el);
    const input = page.el.querySelector<HTMLInputElement>("#import-file")!;
    Object.defineProperty(input, "files", { value: [file()] });
    input.dispatchEvent(new Event("change"));
    await flush(5);
    expect(page.el.querySelector(".imp-demo")?.textContent).toContain("ไฟล์ตัวอย่าง");
    const go = page.el.querySelector<HTMLButtonElement>("#import-commit")!;
    expect(go.disabled).toBe(true);
    go.click();
    expect(calls.length).toBe(1);
  });

  it("refuses a non-xlsx file before uploading", () => {
    const calls = server([]);
    const page = createImportPage({ onClose: vi.fn() });
    document.body.append(page.el);
    const input = page.el.querySelector<HTMLInputElement>("#import-file")!;
    Object.defineProperty(input, "files", { value: [new File(["a,b"], "register.csv")] });
    input.dispatchEvent(new Event("change"));
    expect(page.el.querySelector("[role=alert]")?.textContent).toContain(".xlsx");
    expect(calls.length).toBe(0);
  });
});

it("guide checklist: each step's text is one block next to its number (no word-per-line grid cells)", () => {
  const page = createImportPage({ onClose: vi.fn() });
  for (const li of page.el.querySelectorAll(".imp-check li")) expect(li.childNodes.length).toBe(1);
});
