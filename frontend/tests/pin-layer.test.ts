/** P6.14b — every device pin in one draw call: an icon atlas and instanced screen-sized quads. */
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { MAX_SPREAD, PinLayer, layoutPins, pinSprite } from "../src/scene/pin-layer";

describe("device pins in one draw call (P6.14b)", () => {
  it("pins of any type share one instanced mesh; the same icon and colour share an atlas tile", () => {
    const pins = [pinSprite("monitor", "#3b82f6"), pinSprite("monitor", "#3b82f6"), pinSprite("wifi", "#22c55e")];
    const layer = new PinLayer(pins, "#a3b0c2");
    expect(layer.mesh).toBeInstanceOf(THREE.InstancedMesh);
    expect(layer.mesh.count).toBe(3);
    expect(layer.tiles()).toEqual([0, 0, 1]);
    layer.dispose();
  });

  it("the sprites stay (clicks hit them) but are never drawn themselves", () => {
    const s = pinSprite("monitor", "#3b82f6");
    expect((s.material as THREE.SpriteMaterial).visible).toBe(false);
    expect(s.scale.x).toBeCloseTo(0.045);
  });

  it("each quad sits at its sprite, at the sprite's scale; a hidden pin (labels off) is not drawn", () => {
    const root = new THREE.Group();
    const a = pinSprite("monitor", "#3b82f6"), b = pinSprite("wifi", "#22c55e");
    a.position.set(1, 2, 3);
    a.scale.setScalar(0.06); // selected
    b.visible = false;
    root.add(a, b);
    root.updateMatrixWorld(true);
    const layer = new PinLayer([a, b], "#a3b0c2");
    layer.sync(new THREE.Matrix4());
    const m = new THREE.Matrix4();
    layer.mesh.getMatrixAt(0, m);
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    m.decompose(p, q, s);
    expect(p.toArray()).toEqual([1, 2, 3]);
    expect(s.x).toBeCloseTo(0.06);
    layer.mesh.getMatrixAt(1, m);
    expect(m.elements.every((v) => v === 0)).toBe(true);
    layer.dispose();
  });
});

describe("pins that overlap on screen spread apart", () => {
  const apart = (pts: [number, number][]) => {
    const at = layoutPins(pts).shift.map(([dx, dy], i) => [(pts[i]?.[0] ?? 0) + dx, (pts[i]?.[1] ?? 0) + dy]);
    let min = Infinity;
    at.forEach((a, i) => at.slice(i + 1).forEach((b) => { min = Math.min(min, Math.hypot((a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0))); }));
    return { at, min };
  };

  it("pins that do not touch stay where they are", () => {
    expect(layoutPins([[0, 0], [2, 0], [0, 2]])).toEqual({ shift: [[0, 0], [0, 0], [0, 0]], stacks: [] });
  });

  it("a pile of pins on one desk becomes a grid around the same centre, none covering another", () => {
    const pts: [number, number][] = [[0, 0], [0.3, 0.1], [0.1, 0.4], [0.5, 0.5]]; // MAX_SPREAD pins
    const { at, min } = apart(pts);
    expect(min).toBeGreaterThanOrEqual(0.92);
    const cx = at.reduce((t, p) => t + (p[0] ?? 0), 0) / at.length, ox = pts.reduce((t, p) => t + p[0], 0) / pts.length;
    expect(cx).toBeCloseTo(ox);
  });

  it("left stays left and top stays top", () => {
    const { at } = apart([[-0.2, 0], [0.2, 0]]);
    expect(at[0]?.[0]).toBeLessThan(at[1]?.[0] ?? 0);
    const v = apart([[0, 0.3], [0, -0.3]]).at;
    expect(v[0]?.[1]).toBeGreaterThan(v[1]?.[1] ?? 0);
  });

  it("two groups that would touch once spread are laid out together", () => {
    const { min } = apart([[0, 0], [0.2, 0], [1.3, 0], [1.5, 0]]);
    expect(min).toBeGreaterThanOrEqual(0.92);
  });

  it("zoomed out, a pile bigger than MAX_SPREAD becomes one count at its centre (no wall of badges)", () => {
    const pile: [number, number][] = Array.from({ length: MAX_SPREAD + 3 }, (_, i) => [i * 0.1, (i % 2) * 0.1]);
    const { shift, stacks } = layoutPins([...pile, [10, 10]]);
    expect(stacks).toEqual([pile.map((_, i) => i)]);
    const cx = pile.reduce((t, p) => t + p[0], 0) / pile.length;
    expect((pile[0]?.[0] ?? 0) + (shift[0]?.[0] ?? 0)).toBeCloseTo(cx);
    expect(shift[pile.length]).toEqual([0, 0]); // the far pin is left alone
  });

  it("small groups that keep merging as you zoom out end as one pile, not a growing grid", () => {
    // a row of pairs 1.5 pin sizes apart: each pair spreads into its neighbour, and so on
    const pts: [number, number][] = Array.from({ length: 12 }, (_, i) => [Math.floor(i / 2) * 1.5 + (i % 2) * 0.2, 0]);
    const { stacks } = layoutPins(pts);
    expect(stacks.flat().sort((a, b) => a - b)).toEqual(pts.map((_, i) => i));
  });

  it("a pile's badge shows the count; the rest of the pile is not drawn nor clickable", () => {
    const root = new THREE.Group();
    const pins = Array.from({ length: MAX_SPREAD + 2 }, (_, i) => { const p = pinSprite("monitor", "#3b82f6"); p.position.set(i * 0.001, 0, 0); return p; });
    root.add(...pins);
    root.updateMatrixWorld(true);
    const cam = new THREE.PerspectiveCamera(45, 1, 0.05, 100);
    cam.position.set(0, 0, 5);
    cam.updateMatrixWorld();
    const layer = new PinLayer(pins, "#a3b0c2");
    layer.sync(new THREE.Matrix4(), cam);
    const stack = pins[0]?.userData["stack"] as { count: number; at: THREE.Vector3 } | undefined;
    expect(stack?.count).toBe(MAX_SPREAD + 2);
    expect(stack?.at.x).toBeCloseTo((MAX_SPREAD + 1) * 0.0005);
    expect(pins.slice(1).every((p) => p.userData["stacked"] === true)).toBe(true);
    const m = new THREE.Matrix4();
    layer.mesh.getMatrixAt(1, m);
    expect(m.elements.every((v) => v === 0)).toBe(true);
    // zoomed in: the pile breaks up again
    cam.position.set(0, 0, 0.02);
    cam.updateMatrixWorld();
    layer.sync(new THREE.Matrix4(), cam);
    expect(pins.some((p) => p.userData["stack"] || p.userData["stacked"])).toBe(false);
    layer.dispose();
  });

  it("with a camera, overlapping pins get shifted badges and the click area follows", () => {
    const root = new THREE.Group();
    const a = pinSprite("monitor", "#3b82f6"), b = pinSprite("wifi", "#22c55e");
    a.position.set(0, 0, 0);
    b.position.set(0.01, 0, 0);
    root.add(a, b);
    root.updateMatrixWorld(true);
    const cam = new THREE.PerspectiveCamera(45, 1, 0.05, 100);
    cam.position.set(0, 0, 5);
    cam.updateMatrixWorld();
    const layer = new PinLayer([a, b], "#a3b0c2");
    layer.sync(new THREE.Matrix4(), cam);
    const shift = layer.mesh.geometry.getAttribute("aShift");
    expect(shift.getX(0)).toBeLessThan(0);
    expect(shift.getX(1)).toBeGreaterThan(0);
    expect(a.center.x).toBeCloseTo(0.5 - shift.getX(0));
    const ray = new THREE.Raycaster();
    const at = cam.projectionMatrix.elements[5] ?? 1;
    ray.setFromCamera(new THREE.Vector2(0.5 * 0.045 * at, 0), cam); // where b's badge now is
    expect(ray.intersectObjects([a, b]).map((h) => h.object)).toEqual([b]);
    layer.dispose();
  });
});
