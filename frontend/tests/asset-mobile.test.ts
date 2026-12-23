/** Task 17: the page a QR label opens on a phone (`/a/<asset code>`). */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SearchHit } from "../src/api/search";
import { createAssetMobile } from "../src/pages/asset-mobile";
import { TYPES } from "./fixtures";
import { flush, server } from "./helpers";

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

const HIT: SearchHit = { id: "sw1", name: "Cisco <b>Switch</b> #1", type_code: "switch", asset_code: "NW-SW-01", serial_no: "FOC1",
  ip_address: "192.0.2.2", hostname: null, matched: "asset_code", matched_value: "NW-SW-01", placed: true, floor_id: "f1",
  floor_level: 1, floor_name: "ชั้น 1", room_name: "ห้องระบบไฟ", start_floor: null };

async function open(key: string, routes: Parameters<typeof server>[0]) {
  const calls = server([["GET", "/asset-types", 200, TYPES], ...routes]);
  const el = createAssetMobile(key);
  document.body.append(el);
  await flush(4);
  return { el, calls };
}

describe("the phone page a QR label opens (Task 17)", () => {
  it("says what the device is and where; names are text; one big button opens it on the plan", async () => {
    const { el, calls } = await open("NW-SW-01", [["GET", "/assets/lookup/NW-SW-01", 200, HIT]]);
    expect(calls.some((c) => c.path === "/assets/lookup/NW-SW-01")).toBe(true);
    const h1 = el.querySelector("h1")!;
    expect(h1.textContent).toBe("Cisco <b>Switch</b> #1");
    expect(h1.querySelector("b")).toBeNull();
    expect(el.textContent).toContain("NW-SW-01");
    expect(el.textContent).toContain("ชั้น 1 · ห้องระบบไฟ");
    expect(el.textContent).toContain("192.0.2.2");
    expect(el.textContent).toContain("สวิตช์"); // the type, in Thai
    const go = el.querySelector<HTMLAnchorElement>("a#am-open")!;
    expect(go.getAttribute("href")).toBe("/floors/1?asset=sw1");
  });

  it("a device not on a plan yet says so and offers no plan button", async () => {
    const waiting = { ...HIT, placed: false, floor_id: null, floor_level: null, floor_name: null, room_name: null, start_floor: 2 };
    const { el } = await open("NW-SW-01", [["GET", "/assets/lookup/NW-SW-01", 200, waiting]]);
    expect(el.textContent).toContain("ยังไม่ได้วางบนผัง");
    expect(el.textContent).toContain("ชั้น 2");
    expect(el.querySelector("#am-open")).toBeNull();
  });

  it("an unknown code says so in words, with the way home", async () => {
    const { el } = await open("NOPE", [["GET", "/assets/lookup/NOPE", 404,
      { error: { code: "NOT_FOUND", message: "ไม่พบอุปกรณ์นี้" } }]]);
    expect(el.querySelector("[role=alert]")?.textContent).toContain("ไม่พบอุปกรณ์นี้");
    expect(el.querySelector<HTMLAnchorElement>("a[href='/']")).not.toBeNull();
  });

  it("the code in the address is sent encoded", async () => {
    const { calls } = await open("IT 01/ก", [["GET", "/assets/lookup/IT%2001%2F%E0%B8%81", 200, HIT]]);
    expect(calls.some((c) => c.path === "/assets/lookup/IT%2001%2F%E0%B8%81")).toBe(true);
  });
});

