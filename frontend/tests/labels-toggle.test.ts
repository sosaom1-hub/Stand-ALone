import { afterEach, describe, expect, it, vi } from "vitest";
import { start } from "../src/app";
import { FLOOR, TYPES } from "./fixtures";
import { PERMS, flush, server } from "./helpers";

const me = { user: { id: "1", username: "somchai", display_name: "สมชาย", email: null, role: "it_operator",
  is_active: true, must_change_password: false, last_login_at: null }, csrf_token: "c", permissions: PERMS["it_operator"] ?? [] };
const buildings = [{ id: "b1", code: "HQ", name: "สำนักงานใหญ่", floors: [FLOOR.floor] }];

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

async function boot(): Promise<HTMLElement> {
  localStorage.setItem("itops.view", "2d");
  server([["GET", "/auth/me", 200, me], ["GET", "/buildings", 200, buildings], ["GET", "/asset-types", 200, TYPES],
    ["GET", "/floors/f1", 200, FLOOR]]);
  document.body.replaceChildren();
  const el = document.createElement("div");
  document.body.append(el);
  await start(el);
  await flush(5);
  return el;
}

describe("the ป้ายชื่อ button remembers its choice (SPEC §18.5)", () => {
  it("starts off when it was turned off last time, and saves each change", async () => {
    localStorage.setItem("itops.labels", "off");
    const el = await boot();
    const btn = el.querySelector<HTMLButtonElement>("#labels")!;
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(el.querySelector(".p2-aname")).toBeNull(); // device names hidden on the plan
    btn.click();
    await flush();
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem("itops.labels")).toBe("on");
  });

  it("is on by default", async () => {
    const el = await boot();
    expect(el.querySelector<HTMLButtonElement>("#labels")!.getAttribute("aria-pressed")).toBe("true");
  });
});
