import { describe, expect, it } from "vitest";
import { STATUS_TH, sceneStatus } from "../src/lib/status";

describe("status words", () => {
  it("maps API statuses to the 3D LED names", () => {
    expect(sceneStatus("maintenance")).toBe("maint");
    expect(sceneStatus("down")).toBe("down");
    expect(sceneStatus(undefined)).toBe("nodata");
    expect(STATUS_TH.maintenance).toBe("ปิดปรับปรุง");
  });
});
