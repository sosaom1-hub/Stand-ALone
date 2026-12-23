import { describe, expect, it } from "vitest";
import type { MetricPoint } from "../src/api/monitor";
import { hourly, uptimeChart, latencyChart } from "../src/ui/kit/chart/hourly";

const NOW = new Date("2026-11-11T10:30:00Z");
const pt = (hoursAgo: number, samples: number, ok: number, ms: number | null): MetricPoint =>
  ({ hour: new Date(Date.UTC(2026, 10, 11, 10 - hoursAgo)).toISOString(), samples, ok_samples: ok, avg_latency_ms: ms });

describe("hourly charts", () => {
  it("lays every hour of the range out, with gaps where there was no data", () => {
    const slots = hourly([pt(1, 4, 4, 10), pt(3, 2, 1, 30)], 6, NOW);
    expect(slots.length).toBe(6);
    expect(slots.map((s) => (s ? s.ok_samples : null))).toEqual([null, null, 1, null, 4, null]);
  });

  it("uptime bars: height by share answered, colour by health, a summary for screen readers", () => {
    const svg = uptimeChart([pt(1, 4, 4, 10), pt(2, 4, 1, 30), pt(3, 4, 0, null)], 24, NOW);
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toContain("ความพร้อมใช้งาน");
    const bars = [...svg.querySelectorAll("rect.bar")];
    expect(bars.length).toBe(3);
    expect(bars.map((b) => b.getAttribute("class"))).toEqual(["bar down", "bar warn", "bar ok"]);
    expect(svg.querySelectorAll("rect.bar title").length).toBe(3); // hover tells the hour and numbers
  });

  it("latency line skips hours without answers and says min/avg/max", () => {
    const svg = latencyChart([pt(4, 4, 4, 20), pt(3, 4, 4, 30), pt(2, 4, 0, null), pt(1, 4, 4, 10)], 24, NOW);
    expect(svg.querySelectorAll("path.line").length).toBe(1); // hours 4–3 joined…
    expect(svg.querySelectorAll("circle.pt").length).toBe(1); // …the gap breaks it, hour 1 stands alone
    expect(svg.getAttribute("aria-label")).toContain("ต่ำสุด 10 ms");
    expect(svg.getAttribute("aria-label")).toContain("สูงสุด 30 ms");
  });

  it("an empty range says so instead of drawing nothing", () => {
    const svg = latencyChart([], 24, NOW);
    expect(svg.textContent).toContain("ยังไม่มีข้อมูล");
  });
});
