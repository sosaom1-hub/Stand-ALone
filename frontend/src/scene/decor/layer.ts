/**
 * Decor on a floor, drawn with instancing: every copy of the same model (and size and
 * colour) is one InstancedMesh, so a hundred plants and chairs cost a handful of draw calls.
 * `ownerOf(mesh, instanceId)` turns a raycast hit back into the fixture it came from.
 */
import * as THREE from "three";
import type { Size3 } from "./catalog";
import { DECOR_MATERIAL, decorGeometry } from "./geometry";

export interface DecorItem {
  fixtureId: string; model: string;
  /** world position of the centre (y = height of the centre) */
  x: number; y: number; z: number;
  rotationY: number; size: Size3; color: string | null;
}

export interface DecorLayer {
  group: THREE.Group;
  ownerOf(mesh: THREE.Object3D, instanceId: number | undefined): string | null;
  setVisible(on: boolean): void;
}

export function buildDecorLayer(items: readonly DecorItem[]): DecorLayer {
  const group = new THREE.Group();
  group.name = "decor";
  const byGeo = new Map<THREE.BufferGeometry, DecorItem[]>();
  for (const it of items) {
    const g = decorGeometry(it.model, it.size, it.color);
    byGeo.set(g, [...(byGeo.get(g) ?? []), it]);
  }
  const owners = new Map<THREE.Object3D, string[]>();
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
  for (const [geo, list] of byGeo) {
    const mesh = new THREE.InstancedMesh(geo, DECOR_MATERIAL, list.length);
    list.forEach((it, i) => {
      q.setFromAxisAngle(up, it.rotationY);
      mesh.setMatrixAt(i, m.compose(new THREE.Vector3(it.x, it.y, it.z), q, one));
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData["shared"] = true; // geometry and material are cached: the scene must not dispose them
    owners.set(mesh, list.map((it) => it.fixtureId));
    group.add(mesh);
  }
  return {
    group,
    ownerOf: (mesh, id) => (id === undefined ? null : owners.get(mesh)?.[id] ?? null),
    setVisible(on) { group.visible = on; },
  };
}
