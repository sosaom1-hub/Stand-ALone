import { beforeEach, describe, expect, it, vi } from "vitest";
import { initialTheme, applyTheme, toggleTheme } from "../src/lib/theme";

beforeEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

const prefers = (light: boolean) =>
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: light && q.includes("light") }) as MediaQueryList);

describe("theme", () => {
  it("follows the OS preference when nothing is saved", () => {
    prefers(true);
    expect(initialTheme()).toBe("light");
    prefers(false);
    expect(initialTheme()).toBe("dark");
  });

  it("remembers an explicit choice", () => {
    prefers(false);
    applyTheme("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(initialTheme()).toBe("light");
    expect(toggleTheme()).toBe("dark");
    expect(initialTheme()).toBe("dark");
  });

  it("still works when storage throws", () => {
    prefers(false);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(initialTheme()).toBe("dark");
    expect(() => applyTheme("light")).not.toThrow();
    vi.restoreAllMocks();
  });
});

describe("theme switch animation", () => {
  type VT = { ready: Promise<void>; finished: Promise<void> };
  function stubTransition() {
    const animate = vi.fn();
    const start = vi.fn((update: () => void) => { update(); return { ready: Promise.resolve(), finished: Promise.resolve() } as VT; });
    Object.assign(document, { startViewTransition: start });
    Object.assign(document.documentElement, { animate });
    return { start, animate };
  }
  const motion = (reduce: boolean) =>
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduce && q.includes("reduced-motion") }) as MediaQueryList);

  beforeEach(() => {
    applyTheme("dark");
    delete (document as { startViewTransition?: unknown }).startViewTransition;
    document.documentElement.classList.remove("theme-fade"); // a fade from an earlier test may still be timing out
  });

  it("reveals the new theme as a circle growing from the button", async () => {
    motion(false);
    const { start, animate } = stubTransition();
    const onChange = vi.fn();
    expect(toggleTheme({ x: 100, y: 20 }, onChange)).toBe("light");
    expect(start).toHaveBeenCalledTimes(1);
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(onChange).toHaveBeenCalledWith("light"); // inside the transition, so the 3D scene changes with the page
    await Promise.resolve(); await Promise.resolve();
    const [frames, opts] = animate.mock.calls[0]!;
    expect(frames.clipPath[0]).toBe("circle(0px at 100px 20px)");
    expect(frames.clipPath[1]).toMatch(/^circle\(\d+(\.\d+)?px at 100px 20px\)$/);
    expect(opts.pseudoElement).toBe("::view-transition-new(root)");
  });

  it("without View Transitions it fades colours instead, and still switches", () => {
    motion(false);
    const onChange = vi.fn();
    expect(toggleTheme({ x: 0, y: 0 }, onChange)).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.classList.contains("theme-fade")).toBe(true);
    expect(onChange).toHaveBeenCalledWith("light");
  });

  it("with reduced motion it switches at once, no animation", () => {
    motion(true);
    const { start } = stubTransition();
    expect(toggleTheme({ x: 0, y: 0 })).toBe("light");
    expect(start).not.toHaveBeenCalled();
    expect(document.documentElement.classList.contains("theme-fade")).toBe(false);
    expect(document.documentElement.dataset.theme).toBe("light");
  });
});
