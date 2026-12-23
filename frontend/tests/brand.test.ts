import { afterEach, describe, expect, it, vi } from "vitest";
import { BRAND, loadBranding } from "../src/lib/branding";
import { brand } from "../src/ui/brand";

afterEach(() => vi.unstubAllGlobals());

describe("brand", () => {
  it("shows the logo and the product and company names", () => {
    const el = brand("lg");
    const img = el.querySelector("img")!;
    expect(img.getAttribute("src")).toMatch(/logo/);
    expect(el.textContent).toContain(BRAND.appName);
    expect(el.textContent).toContain(BRAND.company);
  });

  it("takes the names from the server, and keeps the defaults when it cannot answer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ app_name: "Acme IT", company_name: "Acme Co." }), { status: 200 })));
    await loadBranding();
    expect(BRAND).toEqual({ appName: "Acme IT", company: "Acme Co." });
    expect(document.title).toBe("Acme IT");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    await loadBranding();
    expect(BRAND.appName).toBe("Acme IT");
  });
});
