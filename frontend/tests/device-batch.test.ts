/**
 * P6.14b — devices drawn with instancing (SPEC §16.12: floor 1 + 200 devices + 100 decor ≤ 300 draw calls).
 * Copies of a model share geometry, each part of a model is one InstancedMesh; a device keeps its own meshes for
 * picking and highlight, and is drawn by them only while lit up.
 */
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { DeviceBatch } from "../src/scene/device-batch";
import { sharedModel } from "../src/scene/models/shared";
import { STATUS_COLORS, setStatus } from "../src/scene/models";

const SIZE: [number, number, number] = [0.2, 0.42, 0.45];
const pos = (m: THREE.Matrix4) => new THREE.Vector3().setFromMatrixPosition(m);

function three() {
  const root = new THREE.Group();
  const models = ["a", "b", "c"].map((id, i) => {
    const m = sharedModel("pc", SIZE, "#3b82f6");
    m.group.position.set(i * 2, 0.21, 1);
    root.add(m.group);
    return { id, model: m };
  });
  root.updateMatrixWorld(true);
  const batch = new DeviceBatch(models);
  root.add(batch.group);
  return { root, models, batch };
}

describe("devices are instanced (P6.14b)", () => {
  it("copies of a model share geometry but each has its own body and LED material (highlight, status)", () => {
    const a = sharedModel("pc", SIZE, "#3b82f6"), b = sharedModel("pc", SIZE, "#3b82f6");
    expect(a.body.geometry).toBe(b.body.geometry);
    expect(a.body.geometry.userData["shared"]).toBe(true); // a reload must not dispose the cache
    expect(a.body.material).not.toBe(b.body.material);
    expect(a.led?.material).not.toBe(b.led?.material);
    expect(sharedModel("pc", [0.2, 0.5, 0.45], "#3b82f6").body.geometry).not.toBe(a.body.geometry);
  });

  it("one InstancedMesh per model part, however many copies", () => {
    const { batch, models } = three();
    const parts = [models[0]!.model.body, models[0]!.model.detail, models[0]!.model.glass, models[0]!.model.led].filter(Boolean).length;
    expect(batch.group.children.length).toBe(parts);
    for (const c of batch.group.children) expect((c as THREE.InstancedMesh).count).toBe(3);
  });

  it("instances follow their device; a lit-up device is drawn by its own meshes instead", () => {
    const { root, models, batch } = three();
    models[1]!.model.group.position.x = 9; // dragged
    root.updateMatrixWorld(true);
    batch.sync(new THREE.Matrix4(), (id) => id === "c", () => true);
    const body = batch.group.children.find((c) => c.name === "inst-body") as THREE.InstancedMesh;
    const m = new THREE.Matrix4();
    body.getMatrixAt(1, m);
    expect(pos(m).x).toBeCloseTo(9);
    expect(models[1]!.model.body.visible).toBe(false); // drawn by the instance
    body.getMatrixAt(2, m);
    expect(m.elements.every((v) => v === 0)).toBe(true); // c's instance is hidden…
    expect(models[2]!.model.body.visible).toBe(true); // …and its own body shows the highlight
  });

  it("each LED instance has its device's status colour; detail follows level of detail", () => {
    const { models, batch } = three();
    setStatus(models[0]!.model, "down");
    batch.sync(new THREE.Matrix4(), () => false, (id) => id !== "b");
    const led = batch.group.children.find((c) => c.name === "inst-led") as THREE.InstancedMesh;
    const c = new THREE.Color();
    led.getColorAt(0, c);
    expect(c.getHex()).toBe(new THREE.Color(STATUS_COLORS.down).getHex());
    const detail = batch.group.children.find((c) => c.name === "inst-detail") as THREE.InstancedMesh;
    const m = new THREE.Matrix4();
    detail.getMatrixAt(1, m);
    expect(m.elements.every((v) => v === 0)).toBe(true); // far away: no ports and vents
    detail.getMatrixAt(0, m);
    expect(m.elements.some((v) => v !== 0)).toBe(true);
  });

  it("instanced materials are shared, so a floor reload never disposes them", () => {
    const { batch } = three();
    for (const c of batch.group.children) expect(((c as THREE.Mesh).material as THREE.Material).userData["shared"]).toBe(true);
  });
});

describe("heat mode tints the instanced bodies (SPEC §18.5)", () => {
  it("colours each device's body instance and puts it back to white when the mode is off", () => {
    const { root, batch } = three();
    const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    batch.setTint(new Map([["a", "#ff0000"], ["c", "#9aa5b1"]]));
    batch.sync(inv, () => false, () => true);
    const body = batch.group.children.find((c) => c.name === "inst-body") as THREE.InstancedMesh;
    const col = new THREE.Color();
    body.getColorAt(0, col);
    expect(col.r).toBeGreaterThan(col.g); // red-ish (brightened so dark chassis still read)
    body.getColorAt(1, col);
    expect(col.getHex()).toBe(0xffffff); // b has no tint
    batch.setTint(null);
    batch.sync(inv, () => false, () => true);
    body.getColorAt(0, col);
    expect(col.getHex()).toBe(0xffffff);
  });
});
