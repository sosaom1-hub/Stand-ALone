/**
 * CR.6 — ready for a Content-Security-Policy without 'unsafe-inline' (Task 20): such a policy blocks style
 * *attributes* but not styles set through the CSSOM (`el.style`). So the element builders set `style` through
 * `el.style`, and no source file writes a style attribute or parses HTML.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { h } from "../src/lib/dom";
import { s } from "../src/lib/svg";
import indexHtml from "../index.html?raw";

afterEach(() => vi.restoreAllMocks());

describe("styles go through the CSSOM, never a style attribute (CR.6)", () => {
  it("h() applies width, flex and custom properties without setAttribute('style')", () => {
    const spy = vi.spyOn(Element.prototype, "setAttribute");
    const el = h("span", { class: "fill", style: "width:42.5%; flex-grow:3; --c:#123456" });
    expect(spy.mock.calls.some(([k]) => k === "style")).toBe(false);
    expect(el.style.width).toBe("42.5%");
    expect(el.style.flexGrow).toBe("3");
    expect(el.style.getPropertyValue("--c")).toBe("#123456");
    expect(el.className).toBe("fill");
  });

  it("s() does the same for SVG", () => {
    const spy = vi.spyOn(Element.prototype, "setAttribute");
    const el = s("rect", { width: 4, style: "--c:#94a3b8" });
    expect(spy.mock.calls.some(([k]) => k === "style")).toBe(false);
    expect(el.style.getPropertyValue("--c")).toBe("#94a3b8");
    expect(el.getAttribute("width")).toBe("4");
  });

  it("no source file writes a style attribute or HTML by hand", () => {
    const files = import.meta.glob("../src/**/*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    expect(Object.keys(files).length).toBeGreaterThan(50);
    const bad = /setAttribute\(\s*["']style["']|\.innerHTML\s*=|insertAdjacentHTML|outerHTML\s*=|document\.write\(|createElement\(\s*["']style["']/;
    const found = Object.entries(files).filter(([, src]) => bad.test(src)).map(([f]) => f);
    expect(found).toEqual([]);
  });

  it("index.html has no inline script, style element or style attribute (Task 20: e2e can't see these — Vite nonces them)", () => {
    expect(indexHtml).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    expect(indexHtml).not.toMatch(/<style\b/);
    expect(indexHtml).not.toMatch(/\sstyle=/);
    expect(indexHtml).toContain('<script src="/theme.js"></script>');
  });
});
