import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { CATALOG, CATEGORIES, byId, searchDecor } from "../src/scene/decor/catalog";
import { decorGeometry } from "../src/scene/decor/geometry";
import { buildDecorLayer } from "../src/scene/decor/layer";

describe("decor catalog (SPEC §16.12)", () => {
  it("has the five categories, each with its items, and unique ids", () => {
    expect(CATEGORIES.map((c) => c.id)).toEqual(["plants", "storage", "desks", "seating", "office"]);
    for (const c of CATEGORIES) expect(CATALOG.filter((e) => e.category === c.id).length).toBeGreaterThanOrEqual(3);
    expect(new Set(CATALOG.map((e) => e.id)).size).toBe(CATALOG.length);
    expect(CATALOG.length).toBe(25);
    for (const e of CATALOG) expect(e.id).toMatch(/^[a-z0-9][a-z0-9_-]{0,39}$/); // what the API accepts
  });

  it("things you put devices on are desks and cabinets, so surfaceAt() keeps working", () => {
    expect(CATALOG.filter((e) => e.category === "desks").every((e) => e.kind === "desk")).toBe(true);
    expect(byId("cabinet-low")?.kind).toBe("cabinet");
    expect(byId("plant-tall")?.kind).toBe("decor");
    expect(byId("nope")).toBeUndefined();
  });

  it("every model fills its declared box and never sticks out of it", () => {
    for (const e of CATALOG) {
      const g = decorGeometry(e.id, e.size, null);
      g.computeBoundingBox();
      const s = new THREE.Vector3();
      g.boundingBox?.getSize(s);
      const [w, h, d] = e.size;
      const tol = 0.002;
      expect(s.x, `${e.id} width`).toBeLessThanOrEqual(w + tol);
      expect(s.y, `${e.id} height`).toBeLessThanOrEqual(h + tol);
      expect(s.z, `${e.id} depth`).toBeLessThanOrEqual(d + tol);
      expect(s.x, `${e.id} width`).toBeGreaterThan(w * 0.8);
      expect(s.y, `${e.id} height`).toBeGreaterThan(h * 0.8);
      expect(s.z, `${e.id} depth`).toBeGreaterThan(d * 0.8);
      const c = new THREE.Vector3();
      g.boundingBox?.getCenter(c);
      expect(Math.abs(c.y), `${e.id} centred`).toBeLessThan(h * 0.1 + 0.002);
    }
  });

  it("the TV cart (user's photo, floor 5) stands on wheels, a TV-sized frame with a camera shelf on top", () => {
    const e = byId("tv-cart");
    expect(e?.kind).toBe("decor"); // the TV, camera and mini PC on it are devices, placed by height
    expect(e?.category).toBe("office");
    const [w, h, d] = e?.size ?? [0, 0, 0];
    expect(w).toBeGreaterThanOrEqual(0.9);
    expect(h).toBeGreaterThanOrEqual(1.6); // a 75" TV centred around 1.2 m, the camera shelf above it
    expect(d).toBeLessThanOrEqual(0.7);
    expect(searchDecor("ทีวี").map((x) => x.id)).toContain("tv-cart");
    expect(searchDecor("tv stand").map((x) => x.id)).toEqual(["tv-cart"]);
  });

  it("searches Thai, English and keywords, several words at once", () => {
    const ids = (q: string) => searchDecor(q).map((e) => e.id);
    expect(ids("ต้นไม้")).toEqual(expect.arrayContaining(["plant-tall", "plant-desk", "plant-hanging", "planter-box"]));
    expect(ids("plant")).toEqual(expect.arrayContaining(["plant-tall", "plant-desk"]));
    expect(ids("ล็อก")).toEqual(["locker"]);
    expect(ids("LOCKER")).toEqual(["locker"]);
    expect(ids("ตู้ 4")).toEqual(["filing-4"]);
    expect(ids("sofa")).toEqual(["sofa"]);
    expect(ids("")).toHaveLength(CATALOG.length);
    expect(ids("zzz")).toEqual([]);
    expect(searchDecor("โต๊ะ", "desks").every((e) => e.category === "desks")).toBe(true);
  });

  it("caches one geometry per model, size and colour", () => {
    const a = decorGeometry("sofa", [1.8, 0.8, 0.85], null);
    expect(decorGeometry("sofa", [1.8, 0.8, 0.85], null)).toBe(a);
    expect(decorGeometry("sofa", [1.8, 0.8, 0.85], "#336699")).not.toBe(a);
    expect(decorGeometry("sofa", [2, 0.8, 0.85], null)).not.toBe(a);
  });

  it("an unknown model still draws as a plain box of its size", () => {
    const g = decorGeometry("from-the-future", [1, 1, 1], null);
    g.computeBoundingBox();
    expect(g.boundingBox?.max.x).toBeCloseTo(0.5, 3);
  });
});

describe("decor layer: one draw call per model, however many are placed", () => {
  const item = (id: string, model: string, x: number) =>
    ({ fixtureId: id, model, x, z: 0, y: 0, rotationY: 0, size: [0.5, 1.6, 0.5] as [number, number, number], color: null });

  it("groups placed decor into instanced meshes and knows who each instance is", () => {
    const items = [...Array.from({ length: 5 }, (_, i) => item("p" + i, "plant-tall", i)), item("s1", "sofa", 9), item("s2", "sofa", 10)];
    const layer = buildDecorLayer(items);
    const meshes = layer.group.children.filter((o): o is THREE.InstancedMesh => (o as THREE.InstancedMesh).isInstancedMesh);
    expect(meshes.length).toBe(2);
    expect(meshes.map((m) => m.count).sort()).toEqual([2, 5]);
    const sofas = meshes.find((m) => m.count === 2);
    expect(sofas && layer.ownerOf(sofas, 1)).toBe("s2");
    const m = new THREE.Matrix4();
    sofas?.getMatrixAt(0, m);
    expect(new THREE.Vector3().setFromMatrixPosition(m).x).toBeCloseTo(9);
    expect(meshes.every((x) => x.userData["shared"] === true)).toBe(true); // the scene must not dispose cached geometry
  });

  it("hides and shows all decor at once", () => {
    const layer = buildDecorLayer([item("p", "plant-tall", 0)]);
    layer.setVisible(false);
    expect(layer.group.visible).toBe(false);
  });

  it("an empty floor makes an empty layer", () => {
    expect(buildDecorLayer([]).group.children.length).toBe(0);
  });
});
