/** A donut of shares with the total in the middle. */
import { h } from "../../../lib/dom";
import { type Seg, emptyFig, hatch, legend, n, pct, pickable, s, srTable, withTooltip } from "./common";

const R = 42, SW = 14, C = 2 * Math.PI * R, GAP = 2;
let seq = 0;

export function donut(o: { title: string; segs: Seg[]; center: string; onPick: (seg: string) => void }): HTMLElement {
  const total = o.segs.reduce((a, x) => a + x.value, 0);
  if (!total) return emptyFig(o.title);
  const id = `dhatch-${++seq}`;
  const svg = s("svg", { viewBox: "0 0 120 120", class: "donut", role: "group", "aria-label": o.title });
  svg.append(hatch(id));
  const ring = s("g", { transform: "rotate(-90 60 60)", class: "donut-ring" });
  let at = 0;
  const live = o.segs.filter((x) => x.value);
  for (const sg of live) {
    const len = (sg.value / total) * C;
    const arc = s("circle", { cx: 60, cy: 60, r: R, fill: "none", "stroke-width": SW, class: "arc " + sg.cls, "data-seg": sg.key,
      "stroke-dasharray": `${Math.max(0.5, len - (live.length > 1 ? GAP : 0)).toFixed(2)} ${C.toFixed(2)}`, "stroke-dashoffset": (-at).toFixed(2) });
    if (sg.key === "down") arc.setAttribute("stroke", `url(#${id})`);
    pickable(arc, `${sg.label} ${n(sg.value)} (${pct(sg.value, total)}%)`, () => o.onPick(sg.key));
    ring.append(arc);
    at += len;
  }
  svg.append(ring,
    s("text", { x: 60, y: 60, "text-anchor": "middle", class: "donut-total" }, n(total)),
    s("text", { x: 60, y: 76, "text-anchor": "middle", class: "donut-sub" }, o.center));
  const fig = h("figure", { class: "chart chart-donut" }, h("figcaption", {}, o.title),
    h("div", { class: "donut-wrap" }, svg, legend(live)),
    srTable(o.title, ["", "จำนวน", "สัดส่วน"], live.map((x) => [x.label, x.value, `${pct(x.value, total)}%`])));
  withTooltip(fig);
  return fig;
}
