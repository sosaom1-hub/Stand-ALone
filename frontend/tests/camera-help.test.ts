import { afterEach, describe, expect, it } from "vitest";
import { createCameraHelp } from "../src/ui/camera-help";

afterEach(() => document.body.replaceChildren());

describe("camera help", () => {
  const mount = () => {
    const help = createCameraHelp();
    document.body.append(help.button, help.panel);
    return help;
  };

  it("is a labelled toggle that starts closed", () => {
    const { button, panel } = mount();
    expect(button.getAttribute("aria-label")).toBe("วิธีควบคุมมุมมอง (?)");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.getAttribute("aria-controls")).toBe(panel.id);
    expect(panel.hidden).toBe(true);
  });

  it("opens with the Thai summary of every control", () => {
    const { button, panel } = mount();
    button.click();
    expect(panel.hidden).toBe(false);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const text = panel.textContent ?? "";
    for (const want of ["ลากซ้าย", "ลากขวา", "Shift", "สองนิ้ว", "ล้อเมาส์", "W A S D", "Q / E", "ดับเบิลคลิก", "F"]) {
      expect(text).toContain(want);
    }
    expect(panel.querySelectorAll("kbd").length).toBeGreaterThan(5);
  });

  it("closes on a second click, on Escape and with the close button", () => {
    const { button, panel } = mount();
    button.click();
    button.click();
    expect(panel.hidden).toBe(true);
    button.click();
    panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(panel.hidden).toBe(true);
    button.click();
    panel.querySelector<HTMLButtonElement>("button")?.click();
    expect(panel.hidden).toBe(true);
  });

  it("the ? key toggles it, except while typing", () => {
    const { panel } = mount();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "?" }));
    expect(panel.hidden).toBe(false);
    const input = document.createElement("input");
    document.body.append(input);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true }));
    expect(panel.hidden).toBe(false);
  });
});
