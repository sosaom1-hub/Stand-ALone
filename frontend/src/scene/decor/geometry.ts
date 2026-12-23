/**
 * One merged, vertex-coloured geometry per (model, size, colour), built once and shared by every copy on
 * every floor. Shared things are marked `userData.shared` so the scene never disposes them on reload.
 */
import * as THREE from "three";
import { Builder } from "../models/kit";
import { type Size3, byId } from "./catalog";

const cache = new Map<string, THREE.BufferGeometry>();
const FALLBACK = 0x9aa3ad;

const parseHex = (c: string | null): number | null => (c && /^#[0-9a-f]{6}$/i.test(c) ? parseInt(c.slice(1), 16) : null);
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function decorGeometry(model: string, size: Size3, color: string | null): THREE.BufferGeometry {
  const s: Size3 = [r3(size[0]), r3(size[1]), r3(size[2])];
  const key = `${model}|${s.join("x")}|${color ?? ""}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const e = byId(model);
  const b = new Builder();
  const main = parseHex(color) ?? e?.color ?? FALLBACK;
  if (e) e.build(b, s, main);
  else b.box(s[0], s[1], s[2], [0, 0, 0], main); // an unknown model still shows where and how big it is
  const m = b.build();
  const g = m.body.geometry;
  (m.body.material as THREE.Material).dispose();
  m.body.removeFromParent();
  g.userData["shared"] = true;
  g.computeBoundingBox();
  g.computeBoundingSphere();
  cache.set(key, g);
  return g;
}

/** one material for all decor: colour lives in the vertices */
export const DECOR_MATERIAL = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.05 });
DECOR_MATERIAL.userData["shared"] = true;
