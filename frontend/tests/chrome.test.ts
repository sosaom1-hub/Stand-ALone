import { afterEach, describe, expect, it, vi } from "vitest";
import { start } from "../src/app";
import { AP, FLOOR, TYPES } from "./fixtures";
import { PERMS, flush, server } from "./helpers";

// Emoji and Unicode glyphs must not stand in for icons in the interface (DESIGN.md, SPEC §15.13).
const GLYPH = /[\p{Extended_Pictographic}▲▼↻↶↷⟲⟳✕＋－⬠⬚▮◼☰]/u;
const RACK = { asset: FLOOR.assets[0]!.asset, u_capacity: 9, used_u: 1, slots: [], free: [[1, 9]], contents: [] };

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); history.replaceState(null, "", "/"); });

function glyphsIn(root: Element): string[] {
  const found: string[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (GLYPH.test(n.textContent ?? "")) found.push((n.textContent ?? "").trim());
  for (const el of root.querySelectorAll("[placeholder],[title],[aria-label]")) {
    for (const a of ["placeholder", "title", "aria-label"]) {
      const v = el.getAttribute(a);
      if (v && GLYPH.test(v)) found.push(`${a}="${v}"`);
    }
  }
  return found;
}

describe("interface chrome", () => {
  it("uses drawn icons, not emoji, across header, lists, drawer and edit tools", async () => {
    const me = { user: { id: "1", username: "a", display_name: "Admin", email: null, role: "admin", is_active: true,
      must_change_password: false, last_login_at: null }, csrf_token: "c", permissions: PERMS["admin"] };
    server([["GET", "/auth/me", 200, me], ["GET", "/asset-types", 200, TYPES],
      ["GET", "/buildings", 200, [{ id: "b1", code: "HQ", name: "HQ", floors: [FLOOR.floor] }]],
      ["GET", "/floors/f1", 200, FLOOR], ["GET", "/assets/rack", 200, { ...AP, id: "rack", name: "ตู้ Rack 9U", type_code: "rack" }],
      ["GET", "/racks/rack", 200, RACK]]);
    const el = document.createElement("div");
    document.body.replaceChildren(el);
    history.replaceState(null, "", "/floors"); // the floor view itself (since q-perf-dash "/" builds no floor views behind the dashboard)
    await start(el);
    await flush(6);

    el.querySelector<HTMLButtonElement>("#edit-mode")!.click();            // 3D layout dock + palette
    el.querySelector<HTMLButtonElement>('.asset-list [data-id="rack"]')!.click(); // drawer with rack tools
    await flush(6);
    expect(glyphsIn(document.body)).toEqual([]);

    el.querySelector<HTMLButtonElement>("#view-2d")!.click();              // 2D editor tools + plan
    await flush(3);
    expect(glyphsIn(document.body)).toEqual([]);

    // icons are real SVG: tabs, header buttons, list tiles, palette, tools
    for (const sel of ["[role=tab] svg", "#edit-mode svg", ".asset-list [data-id] svg", ".dock .tools svg", "svg.plan2d .p2-asset svg"]) {
      expect(el.querySelector(sel), sel).not.toBeNull();
    }
  });
});
