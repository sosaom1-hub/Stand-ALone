/**
 * Devices drawn with instancing (P6.14b budget). Every part (body, detail, glass, LED) of every copy
 * of a model is one InstancedMesh, so 200 devices cost a call per model and part instead of four each.
 *
 * Each device keeps its own meshes: picking raycasts them, dragging and animations move them, and a lit-up
 * device (selected or hovered — its body glows, which needs its own material) is drawn by them instead of its
 * instance. `sync` copies where each device is now into its instances, every frame that is drawn.
 */
import * as THREE from "three";
import type { Model } from "./models";

type Bucket = "body" | "detail" | "glass" | "led";
interface Slot { id: string; part: THREE.Mesh; bucket: Bucket; mesh: THREE.InstancedMesh; index: number }

const shared = <T extends THREE.Material>(m: T): T => { m.userData["shared"] = true; return m; };
/** one body material for every instance (the per-device ones exist for the highlight) */
export const INSTANCE_BODY = shared(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.25 }));
/** LEDs: white, tinted per instance with the device's status colour */
const INSTANCE_LED = shared(new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
/** all zeros: the instance collapses to nothing and is not drawn */
const ZERO = new THREE.Matrix4().set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);

export class DeviceBatch {
  readonly group = new THREE.Group();
  private readonly slots: Slot[] = [];
  private readonly m = new THREE.Matrix4();
  /** heat mode: a colour per device for its body instance; null = none (white = as modelled) */
  private tint: Map<string, THREE.Color> | null = null;
  private readonly white = new THREE.Color(0xffffff);

  constructor(devices: readonly { id: string; model: Model }[]) {
    this.group.name = "devices";
    const byKey = new Map<string, { geo: THREE.BufferGeometry; bucket: Bucket; part: THREE.Mesh; items: { id: string; part: THREE.Mesh }[] }>();
    for (const { id, model } of devices) {
      for (const [bucket, part] of [["body", model.body], ["detail", model.detail], ["glass", model.glass], ["led", model.led]] as const) {
        if (!part) continue;
        const key = `${part.geometry.uuid}|${bucket}|${part.receiveShadow ? 1 : 0}`;
        let g = byKey.get(key);
        if (!g) { g = { geo: part.geometry, bucket, part, items: [] }; byKey.set(key, g); }
        g.items.push({ id, part });
      }
    }
    for (const { geo, bucket, part, items } of byKey.values()) {
      const material = bucket === "body" ? INSTANCE_BODY : bucket === "led" ? INSTANCE_LED : (part.material as THREE.Material);
      const mesh = new THREE.InstancedMesh(geo, material, items.length);
      mesh.name = `inst-${bucket}`;
      mesh.castShadow = part.castShadow;
      mesh.receiveShadow = part.receiveShadow;
      mesh.renderOrder = part.renderOrder;
      mesh.frustumCulled = false; // instances move (drag); the box would go stale
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (bucket === "led" || bucket === "body") mesh.setColorAt(0, new THREE.Color(0xffffff)); // creates instanceColor
      if (bucket === "body") for (let i = 1; i < items.length; i++) mesh.setColorAt(i, this.white);
      items.forEach((it, index) => this.slots.push({ id: it.id, part: it.part, bucket, mesh, index }));
      this.group.add(mesh);
    }
  }

  /**
   * Bring the instances up to date. `rootInverse` turns world matrices into the group's space; `real(id)` says a
   * device is drawn by its own meshes (lit up); `detailOn(id)` is its level of detail (ports, vents).
   */
  /** Heat mode: tint each device's body. The colour is brightened because it multiplies the model's own
   *  (mostly dark) paint; the status LEDs are not tinted. */
  setTint(colors: Map<string, string> | null): void {
    this.tint = colors
      ? new Map([...colors].map(([id, c]) => [id, new THREE.Color(c).multiplyScalar(2.6)]))
      : null;
  }

  sync(rootInverse: THREE.Matrix4, real: (id: string) => boolean, detailOn: (id: string) => boolean): void {
    for (const s of this.slots) {
      const show = s.bucket !== "detail" || detailOn(s.id);
      const own = real(s.id);
      s.part.visible = own && show;
      s.mesh.setMatrixAt(s.index, own || !show ? ZERO : this.m.multiplyMatrices(rootInverse, s.part.matrixWorld));
      if (s.bucket === "led") s.mesh.setColorAt(s.index, (s.part.material as THREE.MeshBasicMaterial).color);
      else if (s.bucket === "body") s.mesh.setColorAt(s.index, this.tint?.get(s.id) ?? this.white);
    }
    for (const c of this.group.children) {
      const mesh = c as THREE.InstancedMesh;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
}
