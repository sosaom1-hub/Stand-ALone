import { describe, expect, it } from "vitest";
import { type Box, declutter } from "../src/scene/declutter";

const box = (x0: number, y0: number, x1: number, y1: number, priority: number, fixed = false): Box =>
  ({ rect: [x0, y0, x1, y1], priority, fixed });

describe("declutter (3D labels that do not pile up)", () => {
  it("keeps everything that does not overlap", () => {
    expect(declutter([box(0, 0, 10, 10, 1), box(20, 0, 30, 10, 1), box(0, 20, 10, 30, 2)])).toEqual([true, true, true]);
  });

  it("hides the less important of two overlapping labels, whatever the order", () => {
    expect(declutter([box(0, 0, 10, 10, 1), box(5, 5, 15, 15, 3)])).toEqual([false, true]);
    expect(declutter([box(5, 5, 15, 15, 3), box(0, 0, 10, 10, 1)])).toEqual([true, false]);
  });

  it("a device pin always stays and hides any label under it", () => {
    expect(declutter([box(0, 0, 40, 10, 3), box(30, 0, 40, 10, 0, true)])).toEqual([false, true]);
  });

  it("pins never hide each other (they spread out on their own)", () => {
    expect(declutter([box(0, 0, 10, 10, 0, true), box(5, 5, 15, 15, 0, true)])).toEqual([true, true]);
  });

  it("a hidden label does not block another: only what is shown counts", () => {
    // B hides under A; C overlaps only B, so C stays
    expect(declutter([box(0, 0, 10, 10, 3), box(8, 0, 20, 10, 2), box(18, 0, 30, 10, 1)])).toEqual([true, false, true]);
  });

  it("equal priority: the earlier one wins, so the result does not flicker", () => {
    expect(declutter([box(0, 0, 10, 10, 2), box(5, 0, 15, 10, 2)])).toEqual([true, false]);
  });

  it("only a real overlap hides a label: things that nearly touch both stay", () => {
    expect(declutter([box(0, 0, 10, 10, 0, true), box(0, 12, 40, 20, 2)])).toEqual([true, true]);
  });

  it("a gap counts as overlap, so labels never touch", () => {
    expect(declutter([box(0, 0, 10, 10, 2), box(12, 0, 20, 10, 1)], 4)).toEqual([true, false]);
    expect(declutter([box(0, 0, 10, 10, 2), box(12, 0, 20, 10, 1)], 0)).toEqual([true, true]);
  });
});
