import { describe, expect, it } from "vitest";
import {
  type Orbit, cameraPosition, clampOrbit, groundAxes, keyAction, panBy, wheelIntent, zoomToward,
} from "../src/scene/camera";

const orbit = (o: Partial<Orbit> = {}): Orbit => ({ th: 0, ph: 0.9, r: 10, t: { x: 0, y: 0, z: 0 }, ...o });
const floor = { width_m: 20, depth_m: 10 };

describe("groundAxes", () => {
  it("right and forward lie flat on the floor and are perpendicular", () => {
    for (const th of [0, 0.7, 2, -1.3]) {
      const { right, forward } = groundAxes(th);
      expect(Math.hypot(right.x, right.z)).toBeCloseTo(1);
      expect(Math.hypot(forward.x, forward.z)).toBeCloseTo(1);
      expect(right.x * forward.x + right.z * forward.z).toBeCloseTo(0);
    }
  });

  it("forward points from the camera toward the target", () => {
    const o = orbit({ th: 0.6 });
    const cam = cameraPosition(o);
    const { forward } = groundAxes(o.th);
    // camera sits behind the target, opposite to forward
    expect(cam.x * forward.x + cam.z * forward.z).toBeLessThan(0);
  });
});

describe("panBy", () => {
  it("dragging right moves the target left (content follows the cursor), parallel to the floor", () => {
    const o = orbit();
    const t = panBy(o, 100, 0, 800, Math.PI / 4);
    const { right } = groundAxes(o.th);
    expect(t.y).toBe(0);
    expect(t.x * right.x + t.z * right.z).toBeLessThan(0);
  });

  it("dragging down pushes the view forward", () => {
    const o = orbit({ th: 1.1 });
    const t = panBy(o, 0, 50, 800, Math.PI / 4);
    const { forward } = groundAxes(o.th);
    expect(t.x * forward.x + t.z * forward.z).toBeGreaterThan(0);
  });

  it("moves further per pixel when the camera is further away", () => {
    const near = panBy(orbit({ r: 5 }), 100, 0, 800, Math.PI / 4);
    const far = panBy(orbit({ r: 40 }), 100, 0, 800, Math.PI / 4);
    expect(Math.hypot(far.x, far.z)).toBeGreaterThan(Math.hypot(near.x, near.z) * 7);
  });
});

describe("zoomToward", () => {
  it("keeps the point under the cursor fixed (homothety about the hit point)", () => {
    const o = orbit({ th: 0.4, ph: 0.8, r: 20, t: { x: 1, y: 0.6, z: -2 } });
    const hit = { x: 5, y: 0, z: 3 };
    const z = zoomToward(o, hit, 0.5);
    const before = cameraPosition(o);
    const after = cameraPosition(z);
    // hit, old camera and new camera are collinear: the ray through the cursor is unchanged
    const a = { x: before.x - hit.x, y: before.y - hit.y, z: before.z - hit.z };
    const b = { x: after.x - hit.x, y: after.y - hit.y, z: after.z - hit.z };
    expect(b.x / a.x).toBeCloseTo(0.5);
    expect(b.y / a.y).toBeCloseTo(0.5);
    expect(b.z / a.z).toBeCloseTo(0.5);
    expect(z.r).toBeCloseTo(10);
    expect(z.th).toBe(o.th);
  });

  it("zooms about the target when there is no hit point", () => {
    const o = orbit({ t: { x: 2, y: 0, z: 1 } });
    const z = zoomToward(o, null, 1.25);
    expect(z.r).toBeCloseTo(12.5);
    expect(z.t).toEqual(o.t);
  });
});

describe("clampOrbit", () => {
  it("keeps the target within 3 m of the floor edge", () => {
    const c = clampOrbit(orbit({ t: { x: 50, y: -4, z: -50 } }), floor);
    expect(c.t).toEqual({ x: 13, y: 0, z: -8 });
  });

  it("never tilts under the floor and bounds the distance", () => {
    const c = clampOrbit(orbit({ ph: 2.5, r: 0.1 }), floor);
    expect(c.ph).toBeLessThan(Math.PI / 2);
    expect(c.r).toBeGreaterThanOrEqual(1.2);
    expect(clampOrbit(orbit({ ph: -1, r: 999 }), floor).r).toBeLessThanOrEqual(20 * 2.2);
    expect(clampOrbit(orbit({ ph: -1 }), floor).ph).toBeGreaterThan(0);
  });
});

describe("wheelIntent", () => {
  const ev = (o: Partial<{ deltaX: number; deltaY: number; deltaMode: number; ctrlKey: boolean; wheelDeltaY: number }>) =>
    ({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, ...o });

  it("pinch on a trackpad (ctrl+wheel) zooms", () => expect(wheelIntent(ev({ ctrlKey: true, deltaY: 3.2 }))).toBe("zoom"));
  it("line-mode wheel (Firefox mouse) zooms", () => expect(wheelIntent(ev({ deltaMode: 1, deltaY: 3 }))).toBe("zoom"));
  it("a mouse-wheel notch zooms", () => expect(wheelIntent(ev({ deltaY: 100, wheelDeltaY: -120 }))).toBe("zoom"));
  it("Chrome-on-Mac mouse wheel steps zoom", () => expect(wheelIntent(ev({ deltaY: 4.000244140625 * 3 }))).toBe("zoom"));
  it("two-finger trackpad scroll pans", () => {
    expect(wheelIntent(ev({ deltaY: 7, wheelDeltaY: -21 }))).toBe("pan");
    expect(wheelIntent(ev({ deltaX: 12, deltaY: 1 }))).toBe("pan");
  });
});

describe("keyAction", () => {
  const k = (key: string, extra: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) =>
    keyAction({ key, ctrlKey: false, metaKey: false, altKey: false, ...extra });

  it("WASD and arrows pan", () => {
    expect(k("w")).toEqual({ pan: [0, -1] });
    expect(k("ArrowUp")).toEqual({ pan: [0, -1] });
    expect(k("S")).toEqual({ pan: [0, 1] });
    expect(k("a")).toEqual({ pan: [-1, 0] });
    expect(k("ArrowRight")).toEqual({ pan: [1, 0] });
  });

  it("Q/E rotate, +/- zoom, F resets", () => {
    expect(k("q")).toEqual({ rotate: -1 });
    expect(k("e")).toEqual({ rotate: 1 });
    expect(k("+")).toEqual({ zoom: -1 });
    expect(k("=")).toEqual({ zoom: -1 });
    expect(k("-")).toEqual({ zoom: 1 });
    expect(k("f")).toEqual({ reset: true });
  });

  it("ignores shortcuts with modifiers (browser/system keys stay intact)", () => {
    expect(k("w", { metaKey: true })).toBeNull();
    expect(k("f", { ctrlKey: true })).toBeNull();
    expect(k("x")).toBeNull();
  });
});
