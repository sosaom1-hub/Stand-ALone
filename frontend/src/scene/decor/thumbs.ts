/**
 * Card pictures for the arrange panels: each decor model and device type is rendered once
 * from its real geometry into a small image and cached for the session. One small WebGL context does all of
 * them and is released when no picture has been asked for a moment.
 */
import * as THREE from "three";
import type { AssetType } from "../../api/types";
import { modelFor } from "../../lib/device-model";
import { type Model, buildModel } from "../models";
import { ENV_INTENSITY, shineShared, studioEnvironment } from "../environment";
import { SHARED_DEVICE_MATERIALS } from "../models/kit";
import { byId } from "./catalog";
import { DECOR_MATERIAL, decorGeometry } from "./geometry";

const SIZE = 144; // 72 css px at 2×
const IDLE_MS = 3000;
const cache = new Map<string, string>();
let r: { renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera } | null = null;
let broken = false;
let idle = 0;

function setup(): NonNullable<typeof r> {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(SIZE, SIZE, false);
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(2, 4, 3);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6), sun);
  scene.environment = studioEnvironment(renderer); // a picture of the model alone: the whole scene may shine
  scene.environmentIntensity = ENV_INTENSITY.dark;
  return { renderer, scene, camera: new THREE.PerspectiveCamera(30, 1, 0.01, 50) };
}

/** Render `make()` once under `key`; null when WebGL isn't available (cards then show an icon). */
function thumb(key: string, make: () => THREE.Object3D | null, done?: (o: THREE.Object3D) => void): string | null {
  const hit = cache.get(key);
  if (hit) return hit;
  if (broken) return null;
  let obj: THREE.Object3D | null = null;
  try {
    obj = make();
    if (!obj) return null;
    r ??= setup();
    const box = new THREE.Box3().setFromObject(obj);
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    obj.position.sub(sphere.center); // centre it
    r.scene.add(obj);
    // three-quarter view from the front, a little above, framed on the bounding sphere
    const dist = (sphere.radius || 1) / Math.sin(THREE.MathUtils.degToRad(15)) * 1.02;
    r.camera.position.set(dist * 0.55, dist * 0.42, dist * 0.72);
    r.camera.lookAt(0, 0, 0);
    // shared materials carry the 3D view's reflections (another WebGL context): use this renderer's own meanwhile
    const shared = [...SHARED_DEVICE_MATERIALS, DECOR_MATERIAL];
    const saved = shared.map((m) => [m.envMap, m.envMapIntensity] as const);
    shineShared(r.scene.environment, ENV_INTENSITY.dark);
    try { r.renderer.render(r.scene, r.camera); } finally {
      shared.forEach((m, i) => { const [env, k] = saved[i] ?? [null, 1]; m.envMap = env; m.envMapIntensity = k; m.needsUpdate = true; });
    }
    const url = r.renderer.domElement.toDataURL("image/png");
    cache.set(key, url);
    clearTimeout(idle);
    idle = window.setTimeout(release, IDLE_MS);
    return url;
  } catch {
    broken = true;
    release();
    return null;
  } finally {
    if (obj) { obj.removeFromParent(); done?.(obj); }
  }
}

export function decorThumb(id: string): string | null {
  const e = byId(id);
  return e ? thumb(`decor:${id}`, () => new THREE.Mesh(decorGeometry(id, e.size, null), DECOR_MATERIAL)) : null;
}

export function deviceThumb(t: AssetType, name?: string): string | null {
  let m: Model | null = null;
  const look = modelFor({ type_code: t.code, name: name ?? null }, "floor"); // what a new one put on the floor looks like
  const size = look.size ?? [t.default_w_m, t.default_h_m, t.default_d_m];
  return thumb(`type:${look.code}`, () => (m = buildModel(look.code, size, t.color)).group,
    (o) => {
      o.traverse((x) => { (x as THREE.Mesh).geometry?.dispose(); });
      for (const own of [m?.body, m?.led]) (own?.material as THREE.Material | undefined)?.dispose(); // detail/glass are shared
    });
}

function release(): void {
  if (!r) return;
  r.renderer.dispose();
  r.renderer.forceContextLoss();
  r = null;
}
