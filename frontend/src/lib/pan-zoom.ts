/**
 * Pan and zoom for a drawing larger than its frame (q-org-tree-pan): pure maths, no DOM.
 * A view is the drawing's offset in the frame (px) and its scale; the drawing's extent is given in its own
 * unscaled coordinates, so a part the layout pushed to the left of 0 is still inside the bounds and reachable.
 */
export interface View { x: number; y: number; z: number }
/** the drawing's extent, unscaled: [lo, hi] on each axis */
export interface Extent { x0: number; x1: number; y0: number; y1: number }

export const ZMIN = 0.4, ZMAX = 1.5;
export const PAD = 24; // how far an edge of the drawing may come in from the frame's edge

const zClamp = (z: number) => Math.round(Math.min(ZMAX, Math.max(ZMIN, z)) * 100) / 100;

/** one axis: fits → centred (or at PAD from the start); larger → no edge further in than PAD */
function axis(v: number, lo: number, hi: number, z: number, frame: number, centre: boolean): number {
  const size = (hi - lo) * z;
  if (size + 2 * PAD <= frame) return (centre ? (frame - size) / 2 : PAD) - lo * z;
  return Math.min(PAD - lo * z, Math.max(frame - PAD - hi * z, v));
}

/** the nearest view from which every part of the drawing can still be reached; across it centres, down it starts at the top */
export function clampView(v: View, e: Extent, fw: number, fh: number): View {
  const z = zClamp(v.z);
  return { z, x: axis(v.x, e.x0, e.x1, z, fw, true), y: axis(v.y, e.y0, e.y1, z, fh, false) };
}

/** zoom to `z` keeping the drawing's point under (px, py) where it is */
export function zoomAt(v: View, z: number, px: number, py: number): View {
  const nz = zClamp(z);
  const k = nz / v.z;
  return { z: nz, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
}

/** the whole width in the frame, never above 100%; `min` keeps text readable (pan for the rest) */
export function fitView(e: Extent, fw: number, fh: number, min = ZMIN): View {
  const z = Math.max(min, Math.min(1, (fw - 2 * PAD) / Math.max(1, e.x1 - e.x0)));
  return clampView({ x: PAD - e.x0 * z, y: PAD - e.y0 * z, z }, e, fw, fh); // wider than the frame: from its left edge
}

/** put the box (unscaled) across the middle and near the top - "กลับไปที่ AD" */
export function centreOn(v: View, box: Extent, e: Extent, fw: number, fh: number): View {
  return clampView({ z: v.z, x: fw / 2 - ((box.x0 + box.x1) / 2) * v.z, y: PAD - box.y0 * v.z }, e, fw, fh);
}
