/**
 * A value over time as one thin line: no second axis, the y range from the data with a little air,
 * hourly data drawn through its averages with the min–max as a faint band. The numbers are also in a table for
 * screen readers. Text is text (s()/h()), never markup.
 */
import { h } from "../../../lib/dom";
import { s, srTable } from "./common";

export interface LinePoint { t: number; v: number; lo?: number; hi?: number }

const W = 320, H = 90, PAD = 6;

export function lineChart(points: LinePoint[], o: { hours: number; label: string; unit: string }): HTMLElement {
  const t1 = Math.max(...points.map((p) => p.t)), t0 = t1 - o.hours * 3_600_000;
  // with one point the range is just that moment: put it at the right edge ("now")
  const lows = points.map((p) => p.lo ?? p.v), highs = points.map((p) => p.hi ?? p.v);
  const lo = Math.min(...lows), hi = Math.max(...highs);
  const air = (hi - lo) * 0.1 || 1;
  const x = (t: number) => PAD + ((t - t0) / (t1 - t0 || 1)) * (W - 2 * PAD);
  const y = (v: number) => H - PAD - ((v - (lo - air)) / (hi - lo + 2 * air)) * (H - 2 * PAD);
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "line-chart", role: "img", "aria-label": `${o.label} ${o.hours} ชั่วโมงล่าสุด` });
  if (points.some((p) => p.lo !== undefined)) {
    const top = points.map((p) => `${x(p.t).toFixed(1)},${y(p.hi ?? p.v).toFixed(1)}`);
    const bottom = [...points].reverse().map((p) => `${x(p.t).toFixed(1)},${y(p.lo ?? p.v).toFixed(1)}`);
    svg.append(s("polygon", { class: "band", points: [...top, ...bottom].join(" ") }));
  }
  svg.append(s("polyline", { points: points.map((p) => `${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ") }));
  const only = points.length === 1 ? points[0] : undefined; // one value so far: a line has nothing to draw
  if (only) svg.append(s("circle", { cx: x(only.t).toFixed(1), cy: y(only.v).toFixed(1), r: 4 }));
  const fmt = (t: number) => new Date(t).toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const table = srTable(`${o.label} (${o.unit})`, ["เวลา", o.unit],
    points.map((p) => [fmt(p.t), p.v.toFixed(1)]));
  return h("figure", { class: "line-fig" }, svg, h("figcaption", { class: "line-range" },
    h("span", {}, `${(lo).toFixed(0)}–${(hi).toFixed(0)} ${o.unit}`)), table);
}
