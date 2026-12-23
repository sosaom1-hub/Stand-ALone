import { afterEach, describe, expect, it, vi } from "vitest";
import { type BulkReport, openBulkImport } from "../src/ui/bulk-import";
import { flush, server } from "./helpers";

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

const REPORT: BulkReport = {
  new: 1, exists: 1, errors: 1, created: 0, unknown_headers: ["สีโปรด"], missing: [], backup: null,
  rows: [
    { row: 3, status: "new", label: "7-Zip · Igor Pavlov", problems: [] },
    { row: 4, status: "exists", label: "AutoCAD · Autodesk", problems: [] },
    { row: 5, status: "error", label: "Bad", problems: ["ประเภท: ไม่มีค่า \"แจกฟรี\""] },
  ],
};
const dlg = () => document.querySelector<HTMLDialogElement>(".bulk-dlg")!;
const btn = (act: string) => dlg().querySelector<HTMLButtonElement>(`[data-act=${act}]`)!;

describe("bulk import from the template (SPEC §44)", () => {
  it("offers the template, previews first, then imports only on the second step", async () => {
    const calls = server([
      ["POST", "/bulk/software?commit=false", 200, REPORT],
      ["POST", "/bulk/software?commit=true", 200, { ...REPORT, created: 1, backup: "pre-import.dump" }],
    ]);
    const done = vi.fn();
    openBulkImport({ kind: "software", title: "ทะเบียนซอฟต์แวร์", onDone: done });
    expect(dlg().querySelector("[data-act=template]")?.getAttribute("href")).toBe("/api/v1/bulk/software/template");
    expect(btn("bulk-commit").disabled).toBe(true);

    btn("bulk-preview").click();
    await flush();
    expect(dlg().textContent).toContain("เลือกไฟล์ Excel ก่อน");
    expect(calls).toHaveLength(0);

    const input = dlg().querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(input, "files", { value: [new File(["x"], "sw.xlsx")] });
    input.dispatchEvent(new Event("change"));
    btn("bulk-preview").click();
    await flush(4);
    expect([...dlg().querySelectorAll("tbody tr")].map((r) => r.getAttribute("data-result"))).toEqual(["new", "exists", "error"]);
    expect(dlg().textContent).toContain("ไม่มีค่า \"แจกฟรี\"");
    expect(dlg().querySelector("[data-headers]")?.textContent).toContain("สีโปรด");
    expect(btn("bulk-commit").disabled).toBe(false);
    expect(btn("bulk-commit").textContent).toContain("นำเข้า 1 รายการ");
    expect(done).not.toHaveBeenCalled();

    btn("bulk-commit").click();
    await flush(4);
    expect(calls.map((c) => c.path)).toEqual(["/bulk/software?commit=false", "/bulk/software?commit=true"]);
    expect(done).toHaveBeenCalledTimes(1);
    expect(btn("bulk-commit").disabled).toBe(true); // once only
  });

  it("will not import a file without the needed columns", async () => {
    server([["POST", "/bulk/sites?commit=false", 200, { ...REPORT, missing: ["รหัสไซต์"] }]]);
    openBulkImport({ kind: "sites", title: "ไซต์", onDone: vi.fn() });
    const input = dlg().querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(input, "files", { value: [new File(["x"], "s.xlsx")] });
    btn("bulk-preview").click();
    await flush(4);
    expect(dlg().textContent).toContain("ไม่มีคอลัมน์ที่ต้องกรอก: รหัสไซต์");
    expect(btn("bulk-commit").disabled).toBe(true);
  });
});
