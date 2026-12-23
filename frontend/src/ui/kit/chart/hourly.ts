/**
 * Small hourly charts for the drawer (Task 14b): uptime bars and a latency line, plain SVG, no library.
 * Colours come from CSS classes (theme tokens). Each chart is one image with a spoken summary;
 * every bar has a <title> for the exact numbers on hover.
 */
import type { MetricPoint } from "../../../api/monitor";

const NS = "http://www.w3.org/2000/svg";
const W = 300;
const H = 64;
const HOUR = 3_600_000;

function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, text?: string): SVGElementTagNameMap[K] {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

const hh = (d: Date) => d.toLocaleString("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** One slot per hour of the range, oldest first; null where there were no results. */
export function hourly(points: MetricPoint[], hours: number, now: Date): (MetricPoint | null)[] {
  const last = Math.floor(now.getTime() / HOUR) * HOUR;
  const at = new Map(points.map((p) => [Math.floor(new Date(p.hour).getTime() / HOUR) * HOUR, p]));
  return Array.from({ length: hours }, (_, i) => at.get(last - (hours - 1 - i) * HOUR) ?? null);
}

function frame(label: string): SVGSVGElement {
  return s("svg", { viewBox: `0 0 ${W} ${H}`, class: "hchart", role: "img", "aria-label": label, preserveAspectRatio: "none" });
}
function empty(label: string): SVGSVGElement {
  const svg = frame(label + ": ยังไม่มีข้อมูล");
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet"); // text keeps its shape
  svg.append(s("text", { x: W / 2, y: H / 2 + 4, "text-anchor": "middle", class: "hchart-empty" }, "ยังไม่มีข้อมูลในช่วงนี้"));
  return svg;
}

export function uptimeChart(points: MetricPoint[], hours: number, now: Date): SVGSVGElement {
  const slots = hourly(points, hours, now);
  const n = points.reduce((a, p) => a + p.samples, 0);
  if (!n) return empty("ความพร้อมใช้งาน");
  const ok = points.reduce((a, p) => a + p.ok_samples, 0);
  const svg = frame(`ความพร้อมใช้งาน ${hours} ชั่วโมง: ${(100 * ok / n).toFixed(1)}% (${ok}/${n} ครั้ง)`);
  const bw = W / hours;
  slots.forEach((p, i) => {
    if (!p || !p.samples) return;
    const r = p.ok_samples / p.samples;
    const h = r === 0 ? H - 2 : Math.max(3, r * (H - 2)); // a dead hour is a full red bar
    const bar = s("rect", { x: i * bw + bw * 0.12, y: H - h, width: Math.max(1, bw * 0.76), height: h, rx: Math.min(2, bw / 4),
      class: "bar " + (r >= 0.999 ? "ok" : r > 0 ? "warn" : "down") });
    bar.append(s("title", {}, `${hh(new Date(p.hour))} — ตอบ ${p.ok_samples}/${p.samples} ครั้ง`));
    svg.append(bar);
  });
  return svg;
}

export function latencyChart(points: MetricPoint[], hours: number, now: Date): SVGSVGElement {
  const slots = hourly(points, hours, now);
  const vals = slots.map((p) => p?.avg_latency_ms ?? null);
  const have = vals.filter((v): v is number => v !== null);
  if (!have.length) return empty("เวลาตอบสนอง");
  const min = Math.min(...have), max = Math.max(...have), avg = have.reduce((a, b) => a + b, 0) / have.length;
  const svg = frame(`เวลาตอบสนองเฉลี่ยรายชั่วโมง: ต่ำสุด ${min.toFixed(0)} ms, เฉลี่ย ${avg.toFixed(0)} ms, สูงสุด ${max.toFixed(0)} ms`);
  const top = max * 1.15 || 1;
  const x = (i: number) => (i + 0.5) * (W / hours);
  const y = (v: number) => H - 3 - (v / top) * (H - 8);
  let run: string[] = [];
  const flush = () => {
    if (run.length > 1) svg.append(s("path", { d: run.join(" "), class: "line", fill: "none" }));
    else if (run.length === 1) { const [, px, py] = /M([\d.]+) ([\d.]+)/.exec(run[0] ?? "") ?? []; svg.append(s("circle", { cx: px ?? 0, cy: py ?? 0, r: 1.6, class: "pt" })); }
    run = [];
  };
  vals.forEach((v, i) => {
    if (v === null) { flush(); return; }
    run.push(`${run.length ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`);
  });
  flush();
  return svg;
}
