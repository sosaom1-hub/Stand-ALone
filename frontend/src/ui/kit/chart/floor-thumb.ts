/** A tiny 2D plan for a floor card: outline, rooms, a dot per device standing on the floor. */
import type { FloorDetail } from "../../../api/types";
import { s } from "./common";

export function floorThumb(d: FloorDetail): SVGSVGElement {
  const { width_m: w, depth_m: dep } = d.floor;
  const svg = s("svg", { viewBox: `0 0 ${w} ${dep}`, class: "floor-thumb", "aria-hidden": "true", preserveAspectRatio: "xMidYMid meet" });
  svg.append(s("rect", { x: 0, y: 0, width: w, height: dep, class: "outline", rx: 0.2 }));
  for (const r of d.rooms) {
    svg.append(s("polygon", { points: r.polygon.map(([x, y]) => `${x},${y}`).join(" "), class: "room" }));
  }
  const dot = Math.max(w, dep) / 60;
  for (const { placement: p } of d.assets) {
    if (p.mode !== "floor" || p.x_m === null || p.y_m === null) continue;
    svg.append(s("circle", { cx: p.x_m, cy: p.y_m, r: dot, class: "dev" }));
  }
  return svg;
}
