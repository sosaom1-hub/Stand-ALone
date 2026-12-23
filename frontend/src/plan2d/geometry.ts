/**
 * 2D plan geometry. Plan metres, origin top-left, y down. Fixture rotation is clockwise in degrees,
 * which is exactly SVG's rotate() in a y-down space — and matches the 3D view (see lib/plan3d.ts).
 */
import type { Fixture, Floor } from "../api/types";

export type Pt = [number, number];
export interface ViewBox { x: number; y: number; w: number; h: number }
export interface Box { x_m: number; y_m: number; w_m: number; d_m: number; rotation_deg: number }

const MIN_VIEW = 1;
const MAX_VIEW = 1000;
const r6 = (v: number) => Math.round(v * 1e6) / 1e6 + 0; // + 0 turns -0 into 0

const deg = (rad: number) => ((rad * 180) / Math.PI + 360) % 360;

/** A wall/partition/door drawn from a to b: centred between them, w along the line, d = thickness. */
export function segmentFixture(a: Pt, b: Pt, thickness: number): Box {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  return {
    x_m: r6((a[0] + b[0]) / 2), y_m: r6((a[1] + b[1]) / 2),
    w_m: r6(Math.hypot(dx, dy)), d_m: thickness, rotation_deg: r6(deg(Math.atan2(dy, dx))) % 360,
  };
}

/** The two end points of a linear fixture (along its width axis). */
export function segmentOf(f: Pick<Fixture, "x_m" | "y_m" | "w_m" | "rotation_deg">): [Pt, Pt] {
  const t = (f.rotation_deg * Math.PI) / 180;
  const hx = (Math.cos(t) * f.w_m) / 2;
  const hy = (Math.sin(t) * f.w_m) / 2;
  return [[r6(f.x_m - hx), r6(f.y_m - hy)], [r6(f.x_m + hx), r6(f.y_m + hy)]];
}

/** Axis-aligned box dragged between two corners. */
export function rectFixture(a: Pt, b: Pt): Box {
  return {
    x_m: r6((a[0] + b[0]) / 2), y_m: r6((a[1] + b[1]) / 2),
    w_m: r6(Math.abs(b[0] - a[0])), d_m: r6(Math.abs(b[1] - a[1])), rotation_deg: 0,
  };
}

export function fixtureCorners(f: Pick<Fixture, "x_m" | "y_m" | "w_m" | "d_m" | "rotation_deg">): Pt[] {
  const t = (f.rotation_deg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  const hw = f.w_m / 2;
  const hd = f.d_m / 2;
  return ([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]] as Pt[]).map(([x, y]) =>
    [r6(f.x_m + x * c - y * s), r6(f.y_m + x * s + y * c)]);
}

/** Keep b on the horizontal or vertical line through a, whichever is closer (Shift while drawing). */
export function orthogonal(a: Pt, b: Pt): Pt {
  return Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) ? [b[0], a[1]] : [a[0], b[1]];
}

export function clampPoint(p: Pt, f: Floor): Pt {
  return [Math.min(f.width_m, Math.max(0, p[0])), Math.min(f.depth_m, Math.max(0, p[1]))];
}

// ---- polygons ----

export function translatePolygon(poly: Pt[], dx: number, dy: number): Pt[] {
  return poly.map(([x, y]) => [r6(x + dx), r6(y + dy)]);
}

/** Largest part of (dx, dy) that keeps every point of poly on the floor. */
export function clampPolygonDelta(poly: Pt[], f: Floor, dx: number, dy: number): Pt {
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  return [
    r6(Math.min(f.width_m - Math.max(...xs), Math.max(-Math.min(...xs), dx))),
    r6(Math.min(f.depth_m - Math.max(...ys), Math.max(-Math.min(...ys), dy))),
  ];
}

export function moveVertex(poly: Pt[], i: number, p: Pt, f: Floor): Pt[] {
  const q = clampPoint(p, f);
  return poly.map((v, j) => (j === i ? q : v));
}

function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Index i of the edge (poly[i] → poly[i+1]) closest to p. */
export function nearestEdge(poly: Pt[], p: Pt): number {
  let best = 0;
  let bestD = Infinity;
  poly.forEach((a, i) => {
    const d = distToSegment(p, a, poly[(i + 1) % poly.length] as Pt);
    if (d < bestD) { bestD = d; best = i; }
  });
  return best;
}

export function insertVertex(poly: Pt[], edge: number, p: Pt): Pt[] {
  return [...poly.slice(0, edge + 1), p, ...poly.slice(edge + 1)];
}

/** Remove a corner; null when the room would have fewer than 3 corners. */
export function removeVertex(poly: Pt[], i: number): Pt[] | null {
  return poly.length <= 3 ? null : poly.filter((_, j) => j !== i);
}

// ---- view ----

export function fitViewBox(f: Floor, margin = 1): ViewBox {
  return { x: -margin, y: -margin, w: r6(f.width_m + 2 * margin), h: r6(f.depth_m + 2 * margin) };
}

/** Scale the view by `factor` (<1 = zoom in) around plan point p, within sane limits. */
export function zoomViewBox(vb: ViewBox, factor: number, p: Pt): ViewBox {
  const k = Math.min(MAX_VIEW / vb.w, Math.max(MIN_VIEW / Math.min(vb.w, vb.h), factor));
  return { x: r6(p[0] - (p[0] - vb.x) * k), y: r6(p[1] - (p[1] - vb.y) * k), w: r6(vb.w * k), h: r6(vb.h * k) };
}

/** Screen pixel → plan metres for an <svg> using preserveAspectRatio="xMidYMid meet". */
export function clientToPlan(vb: ViewBox, rect: { left: number; top: number; width: number; height: number }, cx: number, cy: number): Pt {
  const k = Math.min(rect.width / vb.w, rect.height / vb.h) || 1;
  const ox = rect.left + (rect.width - vb.w * k) / 2;
  const oy = rect.top + (rect.height - vb.h * k) / 2;
  return [r6(vb.x + (cx - ox) / k), r6(vb.y + (cy - oy) / k)];
}

/** Metres per screen pixel (for hit tolerances and drag thresholds). */
export function metresPerPixel(vb: ViewBox, rect: { width: number; height: number }): number {
  return 1 / (Math.min(rect.width / vb.w, rect.height / vb.h) || 1);
}
