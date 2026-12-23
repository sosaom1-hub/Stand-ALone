import { describe, expect, it } from "vitest";
import { parseRoute, routeFor } from "../src/lib/route";

describe("deep links", () => {
  it("reads /floors/<level>?asset=<id>", () => {
    expect(parseRoute("/floors/2", "?asset=abc-123")).toEqual({ level: 2, asset: "abc-123" });
    expect(parseRoute("/floors/-1", "")).toEqual({ level: -1, asset: null });
    expect(parseRoute("/", "")).toEqual({ level: null, asset: null });
    expect(parseRoute("/", "?asset=x")).toEqual({ level: null, asset: "x" });
  });

  it("ignores junk", () => {
    expect(parseRoute("/floors/abc", "")).toEqual({ level: null, asset: null });
    expect(parseRoute("/floors/1/../../etc", "")).toEqual({ level: null, asset: null });
    expect(parseRoute("/floors/1", "?asset=" + encodeURIComponent("<script>"))).toEqual({ level: 1, asset: null });
  });

  it("builds links", () => {
    expect(routeFor(1, null)).toBe("/floors/1");
    expect(routeFor(3, "a-b")).toBe("/floors/3?asset=a-b");
  });
});
