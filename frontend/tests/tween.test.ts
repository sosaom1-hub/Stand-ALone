import { describe, expect, it } from "vitest";
import { DUR, Tweens, cubicBezier, easeInOut, easeOut, settled, shortestAngle } from "../src/scene/tween";

describe("easing (SPEC §16.6 tokens)", () => {
  it("cubic-bezier curves start at 0, end at 1 and match the CSS shapes", () => {
    for (const e of [easeOut, easeInOut]) {
      expect(e(0)).toBeCloseTo(0, 5);
      expect(e(1)).toBeCloseTo(1, 5);
    }
    expect(easeOut(0.25)).toBeGreaterThan(0.6); // (.22,1,.36,1): fast start
    expect(easeInOut(0.5)).toBeCloseTo(0.5, 2); // symmetric
    expect(easeInOut(0.1)).toBeLessThan(0.05);
    expect(cubicBezier(0, 0, 1, 1)(0.3)).toBeCloseTo(0.3, 3); // linear
  });
  it("durations are the CSS tokens", () => {
    expect(DUR).toEqual({ instant: 90, quick: 160, move: 240, scene: 450 });
  });
});

describe("Tweens", () => {
  it("moves values from → to over the duration, then stops", () => {
    const tw = new Tweens();
    const seen: number[][] = [];
    tw.to("a", [0, 10], [10, 20], 100, (v) => seen.push(v), (t) => t);
    expect(tw.active).toBe(true);
    expect(tw.step(1000)).toBe(true); // first frame fixes the start time
    tw.step(1050);
    expect(seen.at(-1)).toEqual([5, 15]);
    expect(tw.step(1100)).toBe(false);
    expect(seen.at(-1)).toEqual([10, 20]);
    expect(tw.active).toBe(false);
  });

  it("a new tween on the same key replaces the old one", () => {
    const tw = new Tweens();
    const a: number[] = [];
    const b: number[] = [];
    tw.to("k", [0], [1], 100, (v) => a.push(v[0]!));
    tw.to("k", [0], [5], 100, (v) => b.push(v[0]!));
    tw.step(0);
    tw.step(200);
    expect(a.length).toBe(0);
    expect(b.at(-1)).toBe(5);
  });

  it("reduced motion (or a zero duration) lands at once", () => {
    const tw = new Tweens(true);
    let v = -1;
    tw.to("k", [0], [3], 240, (x) => { v = x[0]!; });
    expect(v).toBe(3);
    expect(tw.active).toBe(false);
    const tw2 = new Tweens();
    tw2.to("k", [0], [7], 0, (x) => { v = x[0]!; });
    expect(v).toBe(7);
    expect(tw2.active).toBe(false);
  });

  it("calls done once at the end and can cancel", () => {
    const tw = new Tweens();
    let done = 0;
    tw.to("k", [0], [1], 50, () => {}, easeOut, () => done++);
    tw.step(0);
    tw.step(60);
    tw.step(70);
    expect(done).toBe(1);
    tw.to("c", [0], [1], 50, () => {});
    tw.cancel("c");
    expect(tw.active).toBe(false);
    tw.to("x", [0], [1], 50, () => {});
    tw.to("y", [0], [1], 50, () => {});
    tw.cancelAll();
    expect(tw.active).toBe(false);
  });
});

describe("helpers", () => {
  it("turns the short way round", () => {
    expect(shortestAngle(0, 3 * Math.PI / 2)).toBeCloseTo(-Math.PI / 2);
    expect(shortestAngle(Math.PI / 2, Math.PI)).toBeCloseTo(Math.PI);
  });
  it("knows when the camera has stopped (render only when something moves)", () => {
    const a = { th: 1, ph: 1, r: 10, t: { x: 0, y: 0, z: 0 } };
    expect(settled(a, { ...a, t: { x: 0, y: 0, z: 0 } })).toBe(true);
    expect(settled(a, { ...a, r: 10.5, t: { x: 0, y: 0, z: 0 } })).toBe(false);
    expect(settled(a, { ...a, t: { x: 0.01, y: 0, z: 0 } })).toBe(false);
  });
});
