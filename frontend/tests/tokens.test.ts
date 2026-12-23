import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import css from "../src/styles/tokens.css?raw";

/** CSS custom properties of one theme block, e.g. `:root{...}` or `:root[data-theme=light]{...}`. */
function theme(selector: string): Record<string, string> {
  const start = css.indexOf(selector + "{");
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = css.slice(start + selector.length + 1, css.indexOf("}", start));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}

function rgb(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error("not a 6-digit hex colour: " + hex);
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const SURFACES = ["canvas", "panel", "raised", "overlay"];
const TEXT = ["fg", "fg-muted"];                       // body/secondary text: ≥ 4.5
const STATUS = ["ok", "warn", "down", "nodata", "maint"]; // status text/labels: ≥ 4.5 on panels
const HUES = ["hue-orange", "hue-teal"];                // extra KPI card colours (numbers are text): ≥ 4.5 on panels
const UI = ["line-strong", "accent", "focus"];           // non-text UI (borders, focus ring): ≥ 3

for (const [name, sel] of [["dark", ":root"], ["light", ":root[data-theme=light]"]] as const) {
  describe(`${name} theme tokens`, () => {
    const t = theme(sel);
    const v = (k: string) => { const x = t[k]; if (!x) throw new Error(`--${k} missing in ${name}`); return x; };

    it("defines every token as a hex colour", () => {
      for (const k of [...SURFACES, ...TEXT, ...STATUS, ...HUES, ...UI, "accent-fg", "line"]) expect(v(k)).toMatch(/^#[0-9a-f]{6}$/i);
    });

    it.each(SURFACES.flatMap((s) => TEXT.map((x) => [x, s])))("text %s on %s ≥ 4.5:1", (fg, bg) => {
      expect(contrast(v(fg), v(bg))).toBeGreaterThanOrEqual(4.5);
    });

    it.each([...STATUS, ...HUES].flatMap((s) => ["panel", "raised"].map((b) => [s, b])))("status %s on %s ≥ 4.5:1", (fg, bg) => {
      expect(contrast(v(fg), v(bg))).toBeGreaterThanOrEqual(4.5);
    });

    it("text on the accent button ≥ 4.5:1", () => {
      expect(contrast(v("accent-fg"), v("accent"))).toBeGreaterThanOrEqual(4.5);
    });

    it.each(UI.flatMap((u) => ["canvas", "panel"].map((b) => [u, b])))("UI %s on %s ≥ 3:1", (fg, bg) => {
      expect(contrast(v(fg), v(bg))).toBeGreaterThanOrEqual(3);
    });

    it("panels stand apart from the canvas", () => {
      // dark: each layer is lighter than the one below; light: white panels on a grey canvas
      const [c, p, r] = ["canvas", "panel", "raised"].map((s) => luminance(v(s)));
      if (name === "dark") expect(c! < p! && p! < r!).toBe(true);
      else expect(p! > r! && r! > c!).toBe(true);
    });
  });
}

describe("motion tokens (SPEC §16.6)", () => {
  // Read from disk: vite.config's test.css.include serves only tokens.css as text, so a ?raw glob returned "" for every other file.
  const cssFiles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? cssFiles(join(dir, e.name)) : e.name.endsWith(".css") ? [join(dir, e.name)] : []);
  const all = Object.fromEntries(cssFiles(join(process.cwd(), "src")).map((f) => [f, readFileSync(f, "utf8")]));

  it("reads every stylesheet as real text", () => {
    expect(Object.keys(all).length).toBeGreaterThan(20);
    for (const [file, text] of Object.entries(all)) expect(text.length, file).toBeGreaterThan(0);
  });

  it("defines the durations and curves once, matching scene/tween.ts", () => {
    const t: Record<string, string> = {}; // tokens.css has two plain :root blocks (colours, then scales)
    const normal = css.slice(0, css.indexOf("@media (prefers-reduced-motion"));
    for (const m of normal.matchAll(/:root\{([^}]*)\}/g)) {
      for (const d of m[1]!.matchAll(/--([\w-]+):\s*([^;]+);/g)) t[d[1]!] = d[2]!.trim();
    }
    expect([t["dur-instant"], t["dur-quick"], t["dur-move"], t["dur-scene"]]).toEqual(["90ms", "160ms", "240ms", "450ms"]);
    expect(t["ease-out"]).toBe("cubic-bezier(.22,1,.36,1)");
    expect(t["ease-in-out"]).toBe("cubic-bezier(.65,0,.35,1)");
  });

  it("reduced motion: every duration is 0 except a short fade (≤ 80ms)", () => {
    const block = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    for (const k of ["dur-instant", "dur-quick", "dur-move", "dur-scene"]) expect(block).toMatch(new RegExp(`--${k}:\\s*0ms`));
    const fade = /--dur-fade:\s*(\d+)ms/.exec(block);
    expect(Number(fade?.[1])).toBeLessThanOrEqual(80);
  });

  it("only transform and opacity are animated (no width/height/top/left/grid)", () => {
    for (const [file, text] of Object.entries(all)) {
      for (const m of text.matchAll(/transition:\s*([^;}]+)/g)) {
        expect(m[1], file).not.toMatch(/(?<![\w-])(width|height|top|left|right|bottom|grid-template-columns|margin|padding)\b/);
      }
    }
  });

  it("transitions take their timing from the tokens, not literal ms (UX.15)", () => {
    const literal: string[] = [];
    for (const [file, text] of Object.entries(all)) {
      if (file.endsWith("/tokens.css")) continue;
      for (const m of text.matchAll(/transition(?:-duration|-delay)?:\s*([^;}]+)/g)) {
        // 0s (a visibility switch) and 0.01ms (the global reduced-motion kill switch) are not timing choices
        const hits = (m[1]!.match(/(?<![\w.-])\d*\.?\d+m?s\b/g) ?? []).filter((v) => ![0, 0.01].includes(parseFloat(v)));
        if (hits.length) literal.push(`${file}: ${m[0].trim()}`);
      }
    }
    expect(literal).toEqual([]);
  });

  it("press feedback scales only controls, and stops under reduced motion (UX.12)", () => {
    const css = Object.entries(all).find(([f]) => f.endsWith("/base.css"))![1].replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [...css.matchAll(/([^{}]*:active[^{}]*)\{\s*scale:\s*([^;}]+)/g)].map((m) => [m[1]!.trim(), m[2]!.trim()]);
    expect(rules.map((r) => r[1])).toEqual([".97", "none"]);       // the press, then its reduced-motion off switch
    expect(rules[0]![0]).toBe(rules[1]![0]);                         // same selectors in both
    expect(rules[0]![0]).not.toMatch(/\btr\b|row|(?<![\w-])\.chip:active|\.btn\b/); // no table rows, drag chips or .btn (it has its own nudge)
    const reduced = css.slice(css.indexOf("prefers-reduced-motion"));
    expect(reduced).toContain("scale: none");
  });
});
