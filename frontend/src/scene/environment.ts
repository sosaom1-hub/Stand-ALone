/**
 * Soft studio reflections for every material (premium look): a small procedural room, pre-filtered once per
 * renderer. Nothing is downloaded. Metals and glossy plastics pick up gentle highlights; the lights in the scene
 * still do the real lighting, so the intensity stays low.
 */
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { DECOR_MATERIAL } from "./decor/geometry";
import { INSTANCE_BODY } from "./device-batch";
import { SHARED_DEVICE_MATERIALS } from "./models/kit";

const made = new WeakMap<THREE.WebGLRenderer, THREE.Texture>();

export function studioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const hit = made.get(renderer);
  if (hit) return hit;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const tex = pmrem.fromScene(room, 0.04).texture;
  room.dispose();
  pmrem.dispose();
  made.set(renderer, tex);
  return tex;
}

/** how strongly the studio shows, per theme (light rooms need less) */
export const ENV_INTENSITY = { dark: 0.45, light: 0.3 } as const;

/** give one material the studio reflections */
export function shine(mat: THREE.Material | THREE.Material[] | undefined, env: THREE.Texture | null, intensity: number): void {
  for (const m of Array.isArray(mat) ? mat : mat ? [mat] : []) {
    if (!(m instanceof THREE.MeshStandardMaterial)) continue;
    m.envMap = env;
    m.envMapIntensity = intensity;
    m.needsUpdate = true;
  }
}

/** the materials every device and decor item shares */
export function shineShared(env: THREE.Texture | null, intensity: number): void {
  for (const m of [...SHARED_DEVICE_MATERIALS, DECOR_MATERIAL, INSTANCE_BODY]) shine(m, env, intensity);
}
