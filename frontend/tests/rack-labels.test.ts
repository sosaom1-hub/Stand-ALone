import { describe, expect, it } from "vitest";
import { rackLabelText } from "../src/scene/rack-labels";

describe("rack labels (SPEC §18.5)", () => {
  it("uses the two lines when the rack has them", () => {
    expect(rackLabelText("ตู้ใหญ่", { title: "Main Server Rack", subtitle: "ตู้ Rack เซิร์ฟเวอร์หลัก" }))
      .toEqual({ title: "Main Server Rack", sub: "ตู้ Rack เซิร์ฟเวอร์หลัก" });
  });

  it("falls back to the rack's name, and a lone subtitle stays second", () => {
    expect(rackLabelText("ตู้ Rack 9U", undefined)).toEqual({ title: "ตู้ Rack 9U", sub: null });
    expect(rackLabelText("ตู้ Rack 9U", { title: null, subtitle: "ห้องระบบไฟ" })).toEqual({ title: "ตู้ Rack 9U", sub: "ห้องระบบไฟ" });
  });
});
