/**
 * Device models with shared geometry (P6.14b): the first device of a (model, size, colour) builds it; every other
 * copy reuses the same geometry, so the instanced layer (scene/device-batch) can draw them all in one call per
 * part. Each copy still gets its own meshes, and its own body and LED materials — selection lights the body,
 * monitoring recolours the LED. Cached geometry is marked `userData.shared` so a floor reload never disposes it.
 */
import * as THREE from "three";
import { buildModel } from "./index";
import type { Model } from "./kit";
import type { Size } from "./network";

const templates = new Map<string, Model>();
const r3 = (n: number) => Math.round(n * 1000) / 1000;

function template(code: string, size: Size, accent: string): Model {
  const key = `${code}|${size.map(r3).join("x")}|${accent}`;
  let t = templates.get(key);
  if (!t) {
    t = buildModel(code, size, accent);
    for (const m of [t.body, t.detail, t.glass, t.led]) if (m) m.geometry.userData["shared"] = true;
    templates.set(key, t);
  }
  return t;
}

export function sharedModel(code: string, size: Size, accent: string): Model {
  const t = template(code, size, accent);
  const copy = (m: THREE.Mesh | null, own: boolean): THREE.Mesh | null => {
    if (!m) return null;
    const c = new THREE.Mesh(m.geometry, own ? (m.material as THREE.Material).clone() : m.material);
    c.name = m.name;
    c.castShadow = m.castShadow;
    c.receiveShadow = m.receiveShadow;
    c.renderOrder = m.renderOrder;
    return c;
  };
  const body = copy(t.body, true) as THREE.Mesh;
  const detail = copy(t.detail, false);
  const glass = copy(t.glass, false);
  const led = copy(t.led, true);
  const group = new THREE.Group();
  group.add(...[body, detail, glass, led].filter((m): m is THREE.Mesh => m !== null));
  return { group, body, detail, glass, led, pick: t.pick === t.glass && glass ? glass : body };
}
