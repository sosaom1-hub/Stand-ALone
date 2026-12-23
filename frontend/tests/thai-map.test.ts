import { afterEach, describe, expect, it, vi } from "vitest";
import type { Site } from "../src/api/sites";
import { CENTROIDS, VIEW, project } from "../src/lib/th-geo";
import { PROVINCES } from "../src/lib/th-provinces";
import { createThaiMap, pins, tone } from "../src/ui/thai-map";

afterEach(() => { document.body.replaceChildren(); });

const site = (code: string, over: Partial<Site> = {}): Site => ({
  id: code, version: 1, code, name: `ไซต์ ${code}`, kind: "construction", province_code: null, address: "", lat: null, lon: null,
  contact_name: "", contact_phone: "", status: "active", opened_on: null, closed_on: null, close_reason: "", notes: "", sort: 0,
  created_at: "2026-11-24T00:00:00Z", devices: 0, assets: 0, ...over,
});

describe("sites map (§38.5 ST.2)", () => {
  it("knows the middle of all 77 provinces, inside the map", () => {
    expect(Object.keys(CENTROIDS).sort()).toEqual(Object.keys(PROVINCES).sort());
    for (const [lat, lon] of Object.values(CENTROIDS)) {
      const [x, y] = project(lat, lon);
      expect(x).toBeGreaterThan(0); expect(x).toBeLessThan(VIEW.w);
      expect(y).toBeGreaterThan(0); expect(y).toBeLessThan(VIEW.h);
    }
  });

  it("puts a pin at the coordinates, else the province's middle, else nowhere; more devices = a bigger pin", () => {
    const at = pins([site("A", { lat: 12.68, lon: 101.27, devices: 100 }), site("B", { province_code: "50" }), site("C")]);
    expect(at.map((p) => p.site.code)).toEqual(["A", "B"]);
    const [ax, ay] = project(12.68, 101.27);
    expect(at[0]).toMatchObject({ x: ax, y: ay });
    const cm = CENTROIDS["50"] as readonly [number, number];
    expect(at[1]?.x).toBeCloseTo(project(cm[0], cm[1])[0]);
    expect(at[0]?.r).toBeGreaterThan(at[1]?.r ?? Infinity);
  });

  it("fans out sites on the same spot so none hides another", () => {
    const at = pins([site("A", { province_code: "21" }), site("B", { province_code: "21" }), site("C", { province_code: "21" })]);
    const spots = new Set(at.map((p) => `${p.x.toFixed(0)},${p.y.toFixed(0)}`));
    expect(spots.size).toBe(3);
    // a site at its own coordinates near the province's middle fans out too
    const [a, b] = pins([site("A", { lat: 12.68, lon: 101.27 }), site("B", { province_code: "21" })]);
    expect(Math.hypot((a?.x ?? 0) - (b?.x ?? 0), (a?.y ?? 0) - (b?.y ?? 0))).toBeGreaterThan(2 * 24);
  });

  it("names a pin on hover and opens its site on click or Enter; tells which sites have no place", () => {
    const onOpen = vi.fn();
    const m = createThaiMap({ onOpen });
    document.body.append(m.el);
    m.set([site("RY01", { name: "ไซต์ระยอง", province_code: "21", devices: 3 }), site("XX", { name: "ไม่มีที่" })]);
    const pin = m.el.querySelector<SVGGElement>('[data-pin="RY01"]') as SVGGElement;
    expect(pin.getAttribute("aria-label")).toBe("ไซต์ระยอง · ระยอง · อุปกรณ์ 3 ชิ้น");
    pin.dispatchEvent(new Event("pointerenter"));
    expect(m.el.querySelector(".tm-tip")?.textContent).toContain("ไซต์ระยอง");
    pin.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    pin.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(onOpen.mock.calls).toEqual([["RY01"], ["RY01"]]);
    expect(m.el.querySelector(".tm-missing")?.textContent).toContain("ไม่มีที่");
  });

  it("UX.57: a site outside the user's scope names no count", () => {
    const m = createThaiMap({ onOpen: () => undefined });
    m.set([site("T01", { name: "ไซต์ทดสอบ", province_code: "83", in_scope: false })]);
    expect(m.el.querySelector('[data-pin="T01"]')?.getAttribute("aria-label")).toBe("ไซต์ทดสอบ · ภูเก็ต · นอกขอบเขตบัญชีของคุณ");
  });

  it("draws the land with a gradient and a glowing edge, and a pulse ring only around open sites", () => {
    const m = createThaiMap({ onOpen: () => undefined });
    m.set([site("A", { province_code: "21" }), site("B", { province_code: "50", status: "closed" })]);
    expect(m.el.querySelector(".tm-land")?.getAttribute("fill")).toMatch(/^url\(#tm-grad-\d+\)$/);
    expect(m.el.querySelector(".tm-edge")?.getAttribute("filter")).toMatch(/^url\(#tm-glow-\d+\)$/);
    expect(m.el.querySelector('[data-pin="A"] .tm-ring')).not.toBeNull();
    expect(m.el.querySelector('[data-pin="B"] .tm-ring')).toBeNull();
    expect(m.el.querySelector("[style]")).toBeNull(); // CSP: no style attribute in the markup
  });

  it("gathers 4 or more overlapping sites into one numbered bubble that fans out on click", () => {
    const onOpen = vi.fn();
    const m = createThaiMap({ onOpen });
    document.body.append(m.el);
    m.set(["A", "B", "C", "D"].map((c) => site(c, { province_code: "21" })));
    const bubble = m.el.querySelector<SVGGElement>("[data-cluster]") as SVGGElement;
    expect(bubble.textContent).toContain("4");
    expect(m.el.querySelectorAll("[data-pin]")).toHaveLength(0);
    bubble.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(onOpen).not.toHaveBeenCalled();
    expect(m.el.querySelectorAll("[data-pin]")).toHaveLength(4);
  });

  it("shows a card for the pin under the pointer, and lights the pin for a list row and the row for a pin", () => {
    const page = document.createElement("section");
    page.className = "page";
    const m = createThaiMap({ onOpen: () => undefined });
    const row = document.createElement("button");
    row.dataset["site"] = "RY01";
    page.append(m.el, row);
    document.body.append(page);
    m.set([site("RY01", { name: "ไซต์ระยอง", province_code: "21", devices: 3 })]);
    const pin = m.el.querySelector<SVGGElement>('[data-pin="RY01"]') as SVGGElement;
    pin.dispatchEvent(new Event("pointerenter"));
    const card = m.el.querySelector<HTMLElement>(".tm-card") as HTMLElement;
    expect(card.hidden).toBe(false);
    expect(card.textContent).toContain("ไซต์ระยอง");
    expect(card.textContent).toContain("อุปกรณ์ 3");
    expect(card.classList.contains("is-below")).toBe(false); // Rayong is low on the map: the card opens above
    expect(row.classList.contains("is-hot")).toBe(true);
    pin.dispatchEvent(new Event("pointerleave"));
    expect(card.hidden).toBe(true);
    expect(row.classList.contains("is-hot")).toBe(false);
    row.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(pin.classList.contains("is-hot")).toBe(true);
    row.dispatchEvent(new Event("pointerout", { bubbles: true }));
    expect(pin.classList.contains("is-hot")).toBe(false);
  });

  it("colours a pin by its devices showing ขัดข้อง / เฝ้าระวัง and counts them in the card (q24-fault)", () => {
    expect(tone(site("A", { down: 1, warn: 3 }))).toBe("down");
    expect(tone(site("B", { warn: 2 }))).toBe("warn");
    expect(tone(site("C", { down: 5, status: "closed" }))).toBeNull(); // a closed site is just closed
    const m = createThaiMap({ onOpen: vi.fn() });
    document.body.append(m.el);
    m.set([site("RY01", { name: "ไซต์ระยอง", province_code: "21", devices: 9, down: 2, warn: 1 }),
      site("CM01", { province_code: "50", warn: 1 }), site("SK01", { province_code: "90" })]);
    const tones = Object.fromEntries([...m.el.querySelectorAll(".tm-pin")].map((g) => [g.getAttribute("data-pin"), g.getAttribute("data-tone")]));
    expect(tones).toEqual({ RY01: "down", CM01: "warn", SK01: null });
    const pin = m.el.querySelector('[data-pin="RY01"]') as SVGGElement;
    expect(pin.getAttribute("aria-label")).toBe("ไซต์ระยอง · ระยอง · อุปกรณ์ 9 ชิ้น · ขัดข้อง 2 · เฝ้าระวัง 1");
    pin.dispatchEvent(new Event("pointerenter"));
    expect(m.el.querySelector(".tm-card .tm-faults")?.textContent).toBe("ขัดข้อง 2 · เฝ้าระวัง 1");
  });

  it("zooms in and out with its buttons, keeping pins the same size on screen", () => {
    const m = createThaiMap({ onOpen: vi.fn() });
    document.body.append(m.el);
    m.set([site("RY01", { province_code: "21" })]);
    const svg = m.el.querySelector("svg") as SVGSVGElement;
    const btn = (label: string) => m.el.querySelector<HTMLButtonElement>(`.tm-tools [aria-label="${label}"]`) as HTMLButtonElement;
    const r0 = Number(m.el.querySelector(".tm-dot")?.getAttribute("r"));
    const whole = `0.0 0.0 ${VIEW.w.toFixed(1)} ${VIEW.h.toFixed(1)}`;
    expect(svg.getAttribute("viewBox")).toBe(whole);
    expect(btn("ซูมออก").disabled).toBe(true);
    btn("ซูมเข้า").click();
    const [, , w] = (svg.getAttribute("viewBox") ?? "").split(" ").map(Number);
    expect(w).toBeCloseTo(VIEW.w / 1.6, 0);
    expect(m.el.classList.contains("is-zoomed")).toBe(true);
    expect(Number(m.el.querySelector(".tm-dot")?.getAttribute("r"))).toBeCloseTo(r0 / 1.6, 0);
    for (let i = 0; i < 10; i++) btn("ซูมเข้า").click();
    expect(btn("ซูมเข้า").disabled).toBe(true); // no further than 8×
    btn("ดูทั้งประเทศ").click();
    expect(svg.getAttribute("viewBox")).toBe(whole);
  });

  it("a cluster's number shrinks with the zoom like its bubble (review 28/11)", () => {
    const m = createThaiMap({ onOpen: vi.fn() });
    document.body.append(m.el);
    m.set(["A", "B", "C", "D"].map((c) => site(c, { province_code: "10" })));
    const size = () => Number(m.el.querySelector(".tm-count")?.getAttribute("font-size"));
    const whole = size();
    expect(whole).toBeGreaterThan(0);
    m.el.querySelector<HTMLButtonElement>('.tm-tools [aria-label="ซูมเข้า"]')?.click();
    const zoomedIn = m.el.querySelector(".tm-count") ? size() : 0; // zoomed in, the four may come apart
    if (zoomedIn) expect(zoomedIn).toBeCloseTo(whole / 1.6, 0);
  });
});
