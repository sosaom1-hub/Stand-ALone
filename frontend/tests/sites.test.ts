import { afterEach, describe, expect, it, vi } from "vitest";
import type { Site } from "../src/api/sites";
import { PROVINCES, PROVINCE_OPTIONS } from "../src/lib/th-provinces";
import { createSitesPage, filterSites, siteCodeAt } from "../src/pages/sites";
import { PERMS, flush, server } from "./helpers";

const site = (code: string, name: string, status: Site["status"], province_code: string | null): Site => ({
  id: code, version: 1, code, name, kind: "construction", province_code, address: "", lat: null, lon: null, contact_name: "",
  contact_phone: "", status, opened_on: null, closed_on: status === "closed" ? "2026-11-30" : null, close_reason: "", notes: "", sort: 0,
  created_at: "2026-11-24T00:00:00Z", devices: 0, assets: 0,
});
const LIST = [site("HQ", "สำนักงานใหญ่", "active", "10"), site("RY01", "ไซต์ระยอง", "active", "21"), site("PK01", "ไซต์ภูเก็ต", "closed", "83")];

describe("sites (SPEC §38)", () => {
  it("reads a site address, any case, and nothing else", () => {
    expect(siteCodeAt("/sites/ry01")).toBe("RY01");
    expect(siteCodeAt("/sites")).toBeNull();
    expect(siteCodeAt("/sites/RY01/x")).toBeNull();
    expect(siteCodeAt("/sites/<b>")).toBeNull();
  });

  it("filters by status and searches code, name and province", () => {
    expect(filterSites(LIST, "active", "").map((s) => s.code)).toEqual(["HQ", "RY01"]);
    expect(filterSites(LIST, "closed", "").map((s) => s.code)).toEqual(["PK01"]);
    expect(filterSites(LIST, "all", "ภูเก็ต").map((s) => s.code)).toEqual(["PK01"]);
    expect(filterSites(LIST, "all", "ระยอง").map((s) => s.code)).toEqual(["RY01"]);
    expect(filterSites(LIST, "all", "ry01").map((s) => s.code)).toEqual(["RY01"]);
  });

  it("knows all 77 provinces, the same codes the API accepts", () => {
    expect(Object.keys(PROVINCES)).toHaveLength(77);
    expect(PROVINCE_OPTIONS).toHaveLength(77);
    expect(PROVINCES["21"]).toBe("ระยอง");
    expect(Object.keys(PROVINCES).every((c) => /^(1\d|2[0-7]|[34]\d|5[0-8]|6[0-7]|7[0-7]|8[0-6]|9[0-6])$/.test(c))).toBe(true);
  });
});

describe("a site outside the user's scope (UX.57)", () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); history.replaceState(null, "", "/"); });

  it("shows one notice instead of counts, transfers and the table; the list shows no count either", async () => {
    const mine = { ...site("HQ", "สำนักงานใหญ่", "active", "10"), devices: 9, assets: 9 };
    const other = { ...site("T01", "ไซต์ทดสอบ", "active", "83"), in_scope: false };
    const calls = server([["GET", "/sites", 200, [mine, other]]]);
    const page = createSitesPage({ user: { id: "u", username: "sup1", display_name: "sup1", role: "it_support",
      permissions: PERMS["it_support"] ?? [] } as never, onClose: () => {}, onShowOnFloor: () => {} });
    document.body.append(page.el);
    await page.refresh();
    await flush(4);
    expect(page.el.querySelector('[data-site="T01"] .sw-what')?.textContent).toBe("นอกขอบเขตบัญชีของคุณ");
    page.show("T01");
    await flush(4);
    const notice = page.el.querySelector("[data-out-of-scope]");
    expect(notice?.textContent).toBe("บัญชีของคุณดูอุปกรณ์ได้เฉพาะ สำนักงานใหญ่");
    expect(page.el.querySelector("h2#site-title")?.textContent).toBe("ไซต์ทดสอบ");
    expect(page.el.querySelector(".rr-stats")).toBeNull();
    expect(page.el.querySelector("#asset-add")).toBeNull();
    expect(page.el.querySelector("table")).toBeNull();
    expect(calls.some((c) => c.path.startsWith("/site-transfers") || c.path.startsWith("/assets"))).toBe(false);
  });
});
