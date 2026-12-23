import { afterEach, describe, expect, it, vi } from "vitest";
import { FIT_STEPS, fitHeader, floorLabel, keepFitted } from "../src/ui/header-fit";

afterEach(() => document.body.replaceChildren());

/** a header whose content width depends on how far it has been tightened (jsdom has no layout) */
function header(widths: number[], room: number): HTMLElement {
  const el = document.createElement("header");
  Object.defineProperty(el, "clientWidth", { get: () => room, configurable: true });
  Object.defineProperty(el, "scrollWidth", {
    get: () => widths[Number(el.dataset["fit"] ?? 0)] ?? widths[widths.length - 1], configurable: true,
  });
  return el;
}

describe("the header fits one row on a computer (Q21)", () => {
  it("tightens step by step only as far as it must", () => {
    expect(fitHeader(header([1500, 1150, 1000, 900], 1200))).toBe(1);
    expect(fitHeader(header([1100], 1200))).toBe(0);
    expect(fitHeader(header([1500, 1400], 1200))).toBe(FIT_STEPS); // as tight as it goes
  });

  it("loosens again when there is room", () => {
    let room = 1000;
    const el = header([1500, 1150, 1050, 1000], 1000);
    Object.defineProperty(el, "clientWidth", { get: () => room, configurable: true });
    expect(fitHeader(el)).toBe(3);
    room = 1600;
    expect(fitHeader(el)).toBe(0);
    expect(el.dataset["fit"]).toBe("0");
  });

  it("watches every part of the header, so one that grows later (the people online) tightens it again", () => {
    const seen: Element[] = [];
    vi.stubGlobal("ResizeObserver", class { observe(x: Element) { seen.push(x); } disconnect() {} });
    const el = document.createElement("header");
    const parts = [document.createElement("nav"), document.createElement("div"), document.createElement("span")];
    el.append(...parts);
    document.body.append(el);
    keepFitted(el).dispose();
    vi.unstubAllGlobals();
    expect(seen).toEqual([el, ...parts]);
  });

  it("a floor called 'ชั้น N' shows only its number; any other name shows in full; the name is always spoken", () => {
    expect(floorLabel("ชั้น 3", 3)).toEqual({ text: "3", name: "ชั้น 3" });
    expect(floorLabel("ชั้นลอย", 2)).toEqual({ text: "ชั้นลอย", name: "ชั้นลอย" });
    expect(floorLabel("ชั้น 3", 4)).toEqual({ text: "ชั้น 3", name: "ชั้น 3" });
  });
});
