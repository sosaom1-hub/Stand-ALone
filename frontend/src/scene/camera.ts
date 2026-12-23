/**
 * Camera maths for the 3D floor view, kept free of three.js so it can be unit-tested.
 *
 * The camera orbits a target point: `th` = heading around +Y, `ph` = tilt from straight down (0 = top view),
 * `r` = distance. World axes match lib/plan3d.ts (x right, y up, z toward the viewer of the plan).
 */

export interface Vec3 { x: number; y: number; z: number }
export interface Orbit { th: number; ph: number; r: number; t: Vec3 }

/** Keep the focus point this far (metres) from the floor edge at most. */
export const EDGE_MARGIN_M = 3;
const PH_MIN = 0.08;
const PH_MAX = 1.5; // just above the horizon: never look up from under the floor
const R_MIN = 1.2;

export function cameraPosition(o: Orbit): Vec3 {
  const s = Math.sin(o.ph);
  return { x: o.t.x + o.r * s * Math.sin(o.th), y: o.t.y + o.r * Math.cos(o.ph), z: o.t.z + o.r * s * Math.cos(o.th) };
}

/** Screen-right and screen-forward directions projected flat onto the floor (unit length, y = 0). */
export function groundAxes(th: number): { right: Vec3; forward: Vec3 } {
  return {
    right: { x: Math.cos(th), y: 0, z: -Math.sin(th) },
    forward: { x: -Math.sin(th), y: 0, z: -Math.cos(th) },
  };
}

/**
 * New target after dragging the view by (dx, dy) screen pixels: the floor follows the cursor.
 * Movement stays parallel to the floor whatever the tilt.
 */
export function panBy(o: Orbit, dx: number, dy: number, viewportH: number, fovRad: number): Vec3 {
  const perPx = (2 * o.r * Math.tan(fovRad / 2)) / Math.max(1, viewportH);
  // a vertical screen pixel covers more floor the flatter we look
  const along = (dy * perPx) / Math.max(0.35, Math.cos(o.ph));
  const across = dx * perPx;
  const { right, forward } = groundAxes(o.th);
  return {
    x: o.t.x - right.x * across + forward.x * along,
    y: o.t.y,
    z: o.t.z - right.z * across + forward.z * along,
  };
}

/**
 * Zoom by `factor` (<1 = closer) about the floor point under the cursor. Scaling the camera and target about
 * that point keeps it under the cursor. Without a hit point, zoom about the target.
 */
export function zoomToward(o: Orbit, hit: Vec3 | null, factor: number): Orbit {
  if (!hit) return { ...o, t: { ...o.t }, r: o.r * factor };
  return {
    th: o.th,
    ph: o.ph,
    r: o.r * factor,
    t: { x: hit.x + (o.t.x - hit.x) * factor, y: hit.y + (o.t.y - hit.y) * factor, z: hit.z + (o.t.z - hit.z) * factor },
  };
}

/** Bound the orbit to the floor: target ≤ 3 m outside the edge, no tilting under the floor, sane distance. */
export function clampOrbit(o: Orbit, floor: { width_m: number; depth_m: number }): Orbit {
  const hw = floor.width_m / 2 + EDGE_MARGIN_M;
  const hd = floor.depth_m / 2 + EDGE_MARGIN_M;
  const span = Math.max(floor.width_m, floor.depth_m);
  const c = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  return {
    th: o.th,
    ph: c(o.ph, PH_MIN, PH_MAX),
    r: c(o.r, R_MIN, Math.max(R_MIN, span * 2.2)),
    t: { x: c(o.t.x, -hw, hw), y: c(o.t.y, 0, 3), z: c(o.t.z, -hd, hd) },
  };
}

export interface WheelLike { deltaX: number; deltaY: number; deltaMode: number; ctrlKey: boolean; wheelDeltaY?: number }

/**
 * Mouse wheel → zoom; two-finger trackpad scroll → pan; trackpad pinch (reported as ctrl+wheel) → zoom.
 * Browsers don't say which device sent a wheel event, so this is a heuristic; the caller latches the
 * answer for the rest of a gesture so it can't flip half-way.
 */
export function wheelIntent(e: WheelLike): "zoom" | "pan" {
  if (e.ctrlKey) return "zoom";
  if (e.deltaMode !== 0) return "zoom"; // line/page units: a real wheel (Firefox)
  if (e.deltaX !== 0) return "pan"; // wheels don't scroll sideways; trackpads almost always do a little
  const dy = Math.abs(e.deltaY);
  if (e.wheelDeltaY && e.wheelDeltaY % 120 === 0 && dy >= 50) return "zoom"; // classic notch (Windows/Chrome)
  const step = 4.000244140625; // Chrome on macOS reports mouse-wheel ticks in multiples of this
  if (dy > 0 && Math.abs(dy / step - Math.round(dy / step)) < 1e-6) return "zoom";
  return "pan";
}

export type KeyAction = { pan: [number, number] } | { rotate: 1 | -1 } | { zoom: 1 | -1 } | { reset: true };

/** Keyboard shortcuts for the 3D view. Shortcuts with Ctrl/Cmd/Alt are left to the browser. */
export function keyAction(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): KeyAction | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  switch (e.key.length === 1 ? e.key.toLowerCase() : e.key) {
    case "w": case "ArrowUp": return { pan: [0, -1] };
    case "s": case "ArrowDown": return { pan: [0, 1] };
    case "a": case "ArrowLeft": return { pan: [-1, 0] };
    case "d": case "ArrowRight": return { pan: [1, 0] };
    case "q": return { rotate: -1 };
    case "e": return { rotate: 1 };
    case "+": case "=": return { zoom: -1 };
    case "-": case "_": return { zoom: 1 };
    case "f": return { reset: true };
    default: return null;
  }
}

/** True when a key press belongs to a text field, so camera shortcuts must not react. */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  return el.isContentEditable || el.closest("input, textarea, select, [contenteditable=''], [contenteditable=true]") !== null;
}
