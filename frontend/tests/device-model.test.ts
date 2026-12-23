import { describe, expect, it } from "vitest";
import { MFP_SIZE, NEW_LOOKS, UPS_TOWER_SIZE, modelFor, newBody } from "../src/lib/device-model";

describe("which model a device is drawn with", () => {
  it("a UPS in a rack is a rack unit; on the floor or a desk it is a client tower UPS", () => {
    expect(modelFor({ type_code: "ups" }, "rack_u")).toEqual({ code: "ups", size: null });
    expect(modelFor({ type_code: "ups" }, "floor")).toEqual({ code: "ups_tower", size: UPS_TOWER_SIZE });
    expect(modelFor({ type_code: "ups" }, "container").code).toBe("ups_tower");
  });

  it("a copier / multifunction printer stands on the floor; a desktop printer stays a printer", () => {
    for (const a of [{ name: "Fujifilm Apeos C3070" }, { name: "เครื่องถ่ายเอกสาร ชั้น 1" }, { name: "MFP บัญชี" },
      { name: "เครื่องพิมพ์", model: "DocuCentre-VI C3371" }, { name: "x", vendor: "Konica Minolta", model: "bizhub C300i" }]) {
      expect(modelFor({ type_code: "printer", ...a }, "floor"), a.name).toEqual({ code: "mfp", size: MFP_SIZE });
    }
    expect(modelFor({ type_code: "printer", name: "HP LaserJet M404" }, "floor")).toEqual({ code: "printer", size: null });
    expect(modelFor({ type_code: "printer", name: "เครื่องพิมพ์ ใหม่" }, "floor").code).toBe("printer");
  });

  it("everything else is drawn as its type", () => {
    expect(modelFor({ type_code: "pc", name: "Apeos" }, "floor")).toEqual({ code: "pc", size: null });
    expect(modelFor({ type_code: "switch" }, "rack_u")).toEqual({ code: "switch", size: null });
  });

  it("sizes are real-world: the copier is floor-standing, the client UPS small", () => {
    expect(MFP_SIZE[1]).toBeGreaterThan(1);
    expect(UPS_TOWER_SIZE.every((v) => v < 0.45)).toBe(true);
  });
});

describe("extra cards in the add panel", () => {
  it("the copier card's new name is drawn as the copier", () => {
    const copier = NEW_LOOKS.find((l) => l.look === "mfp")!;
    expect(modelFor({ type_code: copier.type_code, name: copier.newName }, "floor").code).toBe("mfp");
  });
});

describe("the look is the device's own choice (CR.4)", () => {
  it("a chosen look wins over the name: renaming a copier keeps it a copier, and a 'standard' printer stays one", () => {
    expect(modelFor({ type_code: "printer", name: "Printer โซนบัญชี", look: "mfp" }, "floor")).toEqual({ code: "mfp", size: MFP_SIZE });
    expect(modelFor({ type_code: "printer", name: "Fujifilm Apeos C3070", look: "standard" }, "floor")).toEqual({ code: "printer", size: null });
  });

  it("without a choice (devices from before, imports) the name still decides", () => {
    expect(modelFor({ type_code: "printer", name: "Fujifilm Apeos C3070", look: null }, "floor").code).toBe("mfp");
  });

  it("a look only applies to the type it belongs to", () => {
    expect(modelFor({ type_code: "pc", name: "PC", look: "mfp" }, "floor").code).toBe("pc");
  });

  it("a new device from the copier card is saved as a copier; a plain card saves no look", () => {
    const copier = NEW_LOOKS.find((l) => l.look === "mfp")!;
    expect(newBody("printer", copier.newName)).toEqual({ name: copier.newName, type_code: "printer", look: "mfp" });
    expect(newBody("printer", "เครื่องพิมพ์ ใหม่")).toEqual({ name: "เครื่องพิมพ์ ใหม่", type_code: "printer" });
  });
});
