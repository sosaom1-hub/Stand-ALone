import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PANELS_KEY, clampPos, floatingPanel, isTopPanel, resetPanels } from "../src/ui/kit/floating-panel";

/** jsdom has no layout: give the stage and the panel fixed sizes. */
function sized<T extends HTMLElement>(el: T, w: number, h: number): T {
  Object.defineProperty(el, "clientWidth", { configurable: true, get: () => w });
  Object.defineProperty(el, "clientHeight", { configurable: true, get: () => h });
  Object.defineProperty(el, "offsetWidth", { configurable: true, get: () => w });
  Object.defineProperty(el, "offsetHeight", { configurable: true, get: () => h });
  return el;
}

let made: { dispose(): void }[] = [];
function mount(id = "p1", o: { escapable?: boolean } = {}) {
  const stage = sized(document.createElement("div"), 1000, 600);
  const tray = document.createElement("div");
  const el = sized(document.createElement("section"), 300, 200);
  const head = document.createElement("header");
  head.className = "hd";
  head.textContent = "หัว";
  el.append(head);
  stage.append(el, tray);
  document.body.append(stage);
  const fp = floatingPanel({ id, el, label: "แผงทดสอบ", icon: "info", handle: ".hd", container: stage, tray,
    isOpen: () => !el.hidden, min: { w: 240, h: 120 }, max: { w: 500, h: 500 }, ...o });
  made.push(fp);
  return { stage, tray, el, head, fp };
}
const ptr = (type: string, x: number, y: number) =>
  Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }), { pointerId: 1 });
const saved = () => JSON.parse(localStorage.getItem(PANELS_KEY) ?? "{}");

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  for (const m of made) m.dispose();
  made = [];
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("clampPos", () => {
  it("keeps at least 48px of the header on screen", () => {
    expect(clampPos({ x: 2000, y: 9000 }, 300, 1000, 600)).toEqual({ x: 952, y: 552 });
    expect(clampPos({ x: -900, y: -40 }, 300, 1000, 600)).toEqual({ x: -252, y: 0 });
    expect(clampPos({ x: 10, y: 20 }, 300, 1000, 600)).toEqual({ x: 10, y: 20 });
  });
});

describe("floating panel", () => {
  it("is a labelled, non-modal dialog with a minimise button and a resize grip", () => {
    const { el } = mount();
    expect(el.getAttribute("role")).toBe("dialog");
    expect(el.getAttribute("aria-label")).toBe("แผงทดสอบ");
    expect(el.getAttribute("aria-modal")).toBeNull();
    expect(el.classList.contains("fp")).toBe(true);
    expect(el.querySelector(".fp-grip")).not.toBeNull();
  });

  it("drags by the header and remembers where it was put", () => {
    const { el, head } = mount();
    head.dispatchEvent(ptr("pointerdown", 100, 100));
    head.dispatchEvent(ptr("pointermove", 150, 130));
    head.dispatchEvent(ptr("pointerup", 150, 130));
    expect(el.classList.contains("fp-placed")).toBe(true);
    expect([el.style.left, el.style.top]).toEqual(["50px", "30px"]);
    expect(saved()["p1"]).toMatchObject({ x: 50, y: 30 });
  });

  it("can't be dragged out of the stage", () => {
    const { el, head } = mount();
    head.dispatchEvent(ptr("pointerdown", 0, 0));
    head.dispatchEvent(ptr("pointermove", 5000, -400));
    head.dispatchEvent(ptr("pointerup", 5000, -400));
    expect([el.style.left, el.style.top]).toEqual(["952px", "0px"]);
  });

  it("does not start a drag from a button inside the header", () => {
    const { el, head } = mount();
    const b = document.createElement("button");
    head.append(b);
    b.dispatchEvent(ptr("pointerdown", 0, 0));
    b.dispatchEvent(ptr("pointermove", 80, 80));
    expect(el.classList.contains("fp-placed")).toBe(false);
  });

  it("comes back where it was after a reload, pulled inside a smaller screen", () => {
    localStorage.setItem(PANELS_KEY, JSON.stringify({ p1: { x: 4000, y: 40, w: 360, h: 260 } }));
    const { el } = mount();
    expect([el.style.left, el.style.top, el.style.width, el.style.height]).toEqual(["952px", "40px", "360px", "260px"]);
  });

  it("ignores a broken saved value", () => {
    localStorage.setItem(PANELS_KEY, "{not json");
    const { el } = mount();
    expect(el.classList.contains("fp-placed")).toBe(false);
  });

  it("resizes from the corner within its min and max", () => {
    const { el } = mount();
    const grip = el.querySelector<HTMLElement>(".fp-grip")!;
    grip.dispatchEvent(ptr("pointerdown", 300, 200));
    grip.dispatchEvent(ptr("pointermove", 900, 50));
    grip.dispatchEvent(ptr("pointerup", 900, 50));
    expect([el.style.width, el.style.height]).toEqual(["500px", "120px"]);
    expect(saved()["p1"]).toMatchObject({ w: 500, h: 120 });
  });

  it("moves 16px with Alt+arrow while the header has focus", () => {
    const { el, head } = mount();
    head.tabIndex = 0;
    head.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true }));
    head.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true }));
    expect([el.style.left, el.style.top]).toEqual(["16px", "16px"]);
    head.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); // no Alt: not ours
    expect(el.style.left).toBe("16px");
  });

  it("double-clicking the header puts it back to its default place", () => {
    const { el, head } = mount();
    head.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true }));
    head.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(el.classList.contains("fp-placed")).toBe(false);
    expect(el.style.left).toBe("");
    expect(saved()["p1"]).toBeUndefined();
  });

  it("minimises to a chip at the bottom edge and back, and remembers it", () => {
    const { el, tray, fp } = mount();
    fp.minButton.click();
    expect(el.classList.contains("fp-min")).toBe(true);
    const chip = tray.querySelector<HTMLButtonElement>(".fp-chip")!;
    expect(chip.hidden).toBe(false);
    expect(chip.textContent).toContain("แผงทดสอบ");
    expect(saved()["p1"]).toMatchObject({ min: true });
    chip.click();
    expect(el.classList.contains("fp-min")).toBe(false);
    expect(chip.hidden).toBe(true);
    expect(saved()["p1"]?.min).toBeFalsy();
  });

  it("hides the chip while the panel itself is closed", async () => {
    const { el, tray, fp } = mount();
    fp.minimize();
    el.hidden = true;
    await Promise.resolve();
    expect(tray.querySelector<HTMLElement>(".fp-chip")!.hidden).toBe(true);
  });

  it("clicking a panel brings it to the front; only the top one is 'top' for Esc", () => {
    const a = mount("a");
    const b = mount("b");
    a.el.dispatchEvent(ptr("pointerdown", 1, 1));
    expect(Number(a.el.style.zIndex)).toBeGreaterThan(Number(b.el.style.zIndex));
    expect(isTopPanel(a.el)).toBe(true);
    expect(isTopPanel(b.el)).toBe(false);
    a.el.hidden = true; // closed panels don't count
    expect(isTopPanel(b.el)).toBe(true);
    expect(isTopPanel(document.createElement("div"))).toBe(true); // not a floating panel: no opinion
  });

  it("a panel that Esc doesn't close never blocks the others", () => {
    const a = mount("a");
    const dock = mount("dock", { escapable: false });
    dock.el.dispatchEvent(ptr("pointerdown", 1, 1));
    expect(isTopPanel(a.el)).toBe(true);
  });

  it("'จัดหน้าต่างใหม่' puts every panel back and forgets the saved layout", () => {
    const a = mount("a");
    const b = mount("b");
    a.head.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true }));
    b.fp.minimize();
    resetPanels();
    expect(a.el.classList.contains("fp-placed")).toBe(false);
    expect(b.el.classList.contains("fp-min")).toBe(false);
    expect(localStorage.getItem(PANELS_KEY)).toBeNull();
  });

  it("on a phone it is a bottom sheet: no free dragging, saved place not applied", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} }));
    localStorage.setItem(PANELS_KEY, JSON.stringify({ p1: { x: 40, y: 40 } }));
    const { el, head } = mount();
    expect(el.classList.contains("fp-sheet")).toBe(true);
    expect(el.style.left).toBe("");
    head.dispatchEvent(ptr("pointerdown", 0, 0));
    head.dispatchEvent(ptr("pointermove", 80, 80));
    expect(el.style.left).toBe("");
  });
});
