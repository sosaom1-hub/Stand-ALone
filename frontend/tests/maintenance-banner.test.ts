/** While a restore swaps the database (P6.12c), everyone with the app open is told — not only whoever presses save. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMaintenanceBanner } from "../src/ui/maintenance-banner";
import { server } from "./helpers";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); document.body.replaceChildren(); });
const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const health = (maintenance: boolean) => ({ status: "ok", db: "ok", maintenance });

describe("maintenance banner", () => {
  it("appears while the database is being restored, says so in words, and goes when it is over", async () => {
    vi.useFakeTimers();
    server([["GET", "/health", 200, health(false)]]);
    const b = createMaintenanceBanner({ everyMs: 10_000 });
    document.body.append(b.el);
    await b.check();
    expect(b.el.hidden).toBe(true);
    const calls = server([["GET", "/health", 200, health(true)]]);
    await vi.advanceTimersByTimeAsync(10_000);
    await settle();
    expect(calls.some((c) => c.path === "/health")).toBe(true);
    expect(b.el.hidden).toBe(false);
    expect(b.el.getAttribute("role")).toBe("status");
    expect(b.el.textContent).toContain("กำลังกู้คืนฐานข้อมูล");
    expect(b.el.textContent).toContain("แก้ไขไม่ได้ชั่วคราว");
    server([["GET", "/health", 200, health(false)]]);
    await vi.advanceTimersByTimeAsync(10_000);
    await settle();
    expect(b.el.hidden).toBe(true);
  });

  it("checks often while it is up, and stops for good once the banner leaves the page", async () => {
    vi.useFakeTimers();
    server([["GET", "/health", 200, health(true)]]);
    const b = createMaintenanceBanner({ everyMs: 10_000, duringMs: 2_000 });
    document.body.append(b.el);
    await b.check();
    let calls = server([["GET", "/health", 200, health(true)]]);
    await vi.advanceTimersByTimeAsync(2_000);
    await settle();
    expect(calls.filter((c) => c.path === "/health").length).toBe(1); // quick re-checks while it is on
    b.el.remove();
    calls = server([["GET", "/health", 200, health(true)]]);
    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(calls.length).toBe(0);
  });

  it("a failed check changes nothing (the server may be mid-swap)", async () => {
    vi.useFakeTimers();
    server([["GET", "/health", 200, health(true)]]);
    const b = createMaintenanceBanner({ everyMs: 10_000 });
    document.body.append(b.el);
    await b.check();
    server([]); // 404 for everything
    await b.check();
    expect(b.el.hidden).toBe(false);
  });

  it("asks to reload once the API runs another release than this page was built for (SPEC §53.2)", async () => {
    vi.useFakeTimers();
    server([["GET", "/health", 200, { ...health(false), release: "v2026.12.11" }]]);
    const b = createMaintenanceBanner({ everyMs: 10_000, release: "v2026.12.11" });
    document.body.append(b.el, b.reload);
    await b.check();
    expect(b.reload.hidden).toBe(true);
    server([["GET", "/health", 200, { ...health(false), release: "v2026.12.12" }]]);
    await vi.advanceTimersByTimeAsync(10_000);
    await settle();
    expect(b.reload.hidden).toBe(false);
    expect(b.reload.textContent).toContain("มีรุ่นใหม่");
    expect(b.reload.querySelector("button")?.textContent).toContain("รีโหลด");
    expect(b.el.hidden).toBe(true); // not a restore
  });

  it("a working copy is dev on both sides: no bar", async () => {
    server([["GET", "/health", 200, { ...health(false), release: "dev" }]]);
    const b = createMaintenanceBanner();
    document.body.append(b.el, b.reload);
    await b.check();
    expect(b.reload.hidden).toBe(true);
  });
});
