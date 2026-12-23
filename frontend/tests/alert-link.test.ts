import { describe, expect, it } from "vitest";
import { alertLinkPath } from "../src/lib/alert-link";

describe("alertLinkPath", () => {
  it("accepts the clients link", () => {
    expect(alertLinkPath("ดูรายการทั้งหมด: /clients?device=1b2c-3d#unknown")).toBe("/clients?device=1b2c-3d#unknown");
  });
  it.each([
    "ดูรายการทั้งหมด: javascript:alert(1)",
    "ดูรายการทั้งหมด: //evil.com/clients?x=1",
    "ดูรายการทั้งหมด: https://evil.com/clients?x=1",
    "ดูรายการทั้งหมด: /clients?device=a b",
    "ดูรายการทั้งหมด: /clients?device=a%0d",
    "ดูรายการทั้งหมด: /clients?a=<x>",
    "ดูรายการทั้งหมด: /other?device=1",
    "ก่อนหน้า ดูรายการทั้งหมด: /clients?device=1",
    "ดูรายการทั้งหมด: /clients?device=1 ต่อท้าย",
  ])("keeps %s as text", (s) => expect(alertLinkPath(s)).toBeNull());
});
