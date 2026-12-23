import { describe, expect, it } from "vitest";
import { PAD, ZMAX, ZMIN, centreOn, clampView, fitView, zoomAt } from "../src/lib/pan-zoom";

// a 3000 × 1200 drawing whose layout pushed 200 px to the left of 0 (the q-org-tree-pan bug: BD/MC cut off)
const wide = { x0: -200, x1: 2800, y0: 0, y1: 1200 };
const FW = 1200, FH = 700;

describe("pan & zoom (q-org-tree-pan)", () => {
  it("the far left of the drawing can be reached, even the part laid out before 0", () => {
    const left = clampView({ x: 99_999, y: 0, z: 1 }, wide, FW, FH); // dragged as far right as it goes
    expect(left.x + wide.x0 * left.z).toBe(PAD); // the leftmost edge sits PAD inside the frame
    const right = clampView({ x: -99_999, y: 0, z: 1 }, wide, FW, FH);
    expect(right.x + wide.x1 * right.z).toBe(FW - PAD);
    const bottom = clampView({ x: 0, y: -99_999, z: 1 }, wide, FW, FH);
    expect(bottom.y + wide.y1).toBe(FH - PAD);
  });

  it("a drawing that fits is centred across and starts at the top", () => {
    const small = { x0: 0, x1: 400, y0: 0, y1: 300 };
    expect(clampView({ x: -500, y: 900, z: 1 }, small, FW, FH)).toEqual({ x: 400, y: PAD, z: 1 });
  });

  it("zooms around the pointer and stays within its limits", () => {
    const v = zoomAt({ x: 100, y: 50, z: 1 }, 1.25, 600, 300);
    expect((600 - v.x) / v.z).toBeCloseTo((600 - 100) / 1); // the same drawing point under the pointer
    expect((300 - v.y) / v.z).toBeCloseTo(250);
    expect(zoomAt(v, 9, 0, 0).z).toBe(ZMAX);
    expect(zoomAt(v, 0.01, 0, 0).z).toBe(ZMIN);
  });

  it("fit shows the whole width, never above 100%, and keeps a readable minimum", () => {
    const mid = { x0: 0, x1: 2000, y0: 0, y1: 800 };
    expect(fitView(mid, FW, FH).z).toBeCloseTo((FW - 2 * PAD) / 2000, 2);
    expect(fitView({ ...mid, x1: 9000 }, FW, FH).z).toBe(ZMIN);
    expect(fitView({ x0: 0, x1: 300, y0: 0, y1: 100 }, FW, FH).z).toBe(1);
    expect(fitView(wide, FW, FH, 0.8).z).toBe(0.8);
    const f = fitView(wide, FW, FH, 0.8); // too wide even then: it opens at the top-left edge, not part-way in
    expect([f.x + wide.x0 * f.z, f.y + wide.y0 * f.z]).toEqual([PAD, PAD]);
  });

  it("goes back to one box: across the middle, near the top", () => {
    const ad = { x0: 1300, x1: 1500, y0: 140, y1: 230 };
    const v = centreOn({ x: 0, y: -400, z: 1 }, ad, wide, FW, FH);
    expect(v.x + 1400).toBe(FW / 2);
    expect(v.y + 140).toBe(PAD);
  });
});
