import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TOUR_MS, createRackTour, tourSteps } from "../src/ui/rack-tour";

const RACKS = [{ id: "r1", name: "Main Server Rack" }, { id: "r2", name: "Network Rack" }];

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function make() {
  const goRack = vi.fn();
  const overview = vi.fn();
  const t = createRackTour({ goRack, overview });
  document.body.replaceChildren(t.el);
  return { t, goRack, overview };
}

describe("go to a rack and the tour (SPEC §18.3 story 4)", () => {
  it("walks overview → each rack, round and round", () => {
    expect(tourSteps(RACKS)).toEqual(["overview", "r1", "r2"]);
    expect(TOUR_MS).toBe(4500);
  });

  it("shows one button per rack, hidden on a floor without racks", () => {
    const { t, goRack } = make();
    expect(t.el.hidden).toBe(true);
    t.setRacks(RACKS);
    expect(t.el.hidden).toBe(false);
    const btns = [...t.el.querySelectorAll<HTMLButtonElement>("button[data-rack]")];
    expect(btns.map((b) => b.textContent)).toEqual(["Main Server Rack", "Network Rack"]);
    btns[1]!.click();
    expect(goRack).toHaveBeenCalledWith("r2");
  });

  it("tours every 4.5 s and stops when someone touches the scene or presses a button", () => {
    const { t, goRack, overview } = make();
    t.setRacks(RACKS);
    const tour = t.el.querySelector<HTMLButtonElement>("button[data-tour]")!;
    tour.click();
    expect(tour.getAttribute("aria-pressed")).toBe("true");
    expect(overview).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(TOUR_MS);
    expect(goRack).toHaveBeenLastCalledWith("r1");
    vi.advanceTimersByTime(TOUR_MS * 2);
    expect(goRack).toHaveBeenLastCalledWith("r2");
    expect(overview).toHaveBeenCalledTimes(2); // back to the overview, and on
    t.stop(); // the scene was touched
    expect(t.running()).toBe(false);
    expect(tour.getAttribute("aria-pressed")).toBe("false");
    vi.advanceTimersByTime(TOUR_MS * 4);
    expect(goRack).toHaveBeenCalledTimes(2);
    tour.click();
    t.el.querySelector<HTMLButtonElement>("button[data-rack]")!.click(); // a rack button also stops it
    expect(t.running()).toBe(false);
  });

  it("stops when the floor changes and has no racks", () => {
    const { t } = make();
    t.setRacks(RACKS);
    t.el.querySelector<HTMLButtonElement>("button[data-tour]")!.click();
    t.setRacks([]);
    expect(t.running()).toBe(false);
    expect(t.el.hidden).toBe(true);
  });

  it("marks the rack in view, and the tour button reads หยุด with a countdown while it runs", () => {
    const { t } = make();
    t.setRacks(RACKS);
    const [a, b] = [...t.el.querySelectorAll<HTMLButtonElement>("button[data-rack]")];
    b!.click();
    expect(b!.getAttribute("aria-current")).toBe("true");
    expect(a!.hasAttribute("aria-current")).toBe(false);
    const tour = t.el.querySelector<HTMLButtonElement>("button[data-tour]")!;
    tour.click();
    expect(tour.textContent).toBe("หยุด");
    expect(tour.classList.contains("ticking")).toBe(true);
    expect(t.el.querySelector("[aria-current]")).toBeNull(); // the overview first
    vi.advanceTimersByTime(TOUR_MS);
    expect(a!.getAttribute("aria-current")).toBe("true");
    t.stop();
    expect(tour.textContent).toBe("ทัวร์");
    expect(tour.classList.contains("ticking")).toBe(false);
  });
});
