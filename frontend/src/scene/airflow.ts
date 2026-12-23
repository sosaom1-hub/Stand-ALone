/**
 * Cold air from the wall A/C units drifting down towards the racks: ~70 particles
 * in one THREE.Points (one draw call). The scene only animates it while the effect is on, the room is in view and
 * the tab is visible; reduced motion turns it off. `stepAir` is pure so the motion is tested without WebGL.
 */
import * as THREE from "three";

export const AIR_COUNT = 70;
const LIFE = 2.6; // seconds before a particle is recycled at an outlet
const SPEED = 0.55; // m/s out of the outlet
const SINK = 0.35; // m/s² — cold air falls

/** an outlet in world space: where it is and which way its front faces (unit x/z) */
export interface AirSource { x: number; y: number; z: number; nx: number; nz: number }
export interface AirTarget { x: number; y: number; z: number }

export interface AirState {
  sources: AirSource[]; target: AirTarget;
  pos: Float32Array; vel: Float32Array; life: Float32Array;
}

export function initAir(sources: AirSource[], target: AirTarget, rand: () => number = Math.random): AirState {
  const n = sources.length ? AIR_COUNT : 0;
  const s: AirState = { sources, target, pos: new Float32Array(n * 3), vel: new Float32Array(n * 3), life: new Float32Array(n) };
  for (let i = 0; i < n; i++) spawn(s, i, rand, rand() * LIFE); // staggered, so the stream is already flowing
  return s;
}

function spawn(s: AirState, i: number, rand: () => number, age = 0): void {
  const src = s.sources[i % s.sources.length];
  if (!src) return;
  const side = (rand() - 0.5) * 0.7; // across the outlet's width
  const px = src.x + -src.nz * side + src.nx * 0.12;
  const pz = src.z + src.nx * side + src.nz * 0.12;
  const py = src.y - 0.05 - rand() * 0.08;
  // out of the outlet, bent towards the target
  let dx = s.target.x - px, dz = s.target.z - pz;
  const len = Math.hypot(dx, dz) || 1;
  dx = dx / len * 0.5 + src.nx * 0.5;
  dz = dz / len * 0.5 + src.nz * 0.5;
  s.vel[i * 3] = dx * SPEED;
  s.vel[i * 3 + 1] = -0.05 - rand() * 0.1;
  s.vel[i * 3 + 2] = dz * SPEED;
  s.pos[i * 3] = px;
  s.pos[i * 3 + 1] = py;
  s.pos[i * 3 + 2] = pz;
  s.life[i] = 0;
  if (age > 0) for (let t = 0; t < age; t += 0.05) move(s, i, 0.05);
}

function move(s: AirState, i: number, dt: number): void {
  const p = s.pos, v = s.vel, a = i * 3;
  v[a + 1] = (v[a + 1] ?? 0) - SINK * dt;
  for (let k = a; k < a + 3; k++) p[k] = (p[k] ?? 0) + (v[k] ?? 0) * dt;
  s.life[i] = (s.life[i] ?? 0) + dt;
}

/** advance every particle by dt seconds; recycle the ones that are old or have reached the floor */
export function stepAir(s: AirState, dt: number, rand: () => number = Math.random): void {
  for (let i = 0; i < s.life.length; i++) {
    move(s, i, dt);
    if ((s.life[i] ?? 0) > LIFE || (s.pos[i * 3 + 1] ?? 0) < 0.05) spawn(s, i, rand);
  }
}

export function createAirflow(sources: AirSource[], target: AirTarget): { points: THREE.Points; step(dt: number): void; dispose(): void } {
  const state = initAir(sources, target);
  const geo = new THREE.BufferGeometry();
  const attr = new THREE.BufferAttribute(state.pos, 3);
  attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("position", attr);
  const mat = new THREE.PointsMaterial({ color: 0x9be7ff, size: 0.045, transparent: true, opacity: 0.75, depthWrite: false });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false; // the box moves every frame; the scene decides when to animate it
  points.renderOrder = 5;
  return {
    points,
    step(dt: number) { stepAir(state, dt); attr.needsUpdate = true; },
    dispose() { geo.dispose(); mat.dispose(); },
  };
}

/** an item as the scene places it: centre, size [w, h, d], turn about y (radians) */
export interface Placed { x: number; y: number; z: number; size: [number, number, number]; rotationY: number }

/** Outlets from the A/C units (bottom-front of each), and where the air goes: the racks near them, or
 *  straight out and down when there are none. Null when there is no A/C on the floor. */
export function airSetup(aircons: Placed[], racks: Placed[]): { sources: AirSource[]; target: AirTarget } | null {
  if (!aircons.length) return null;
  const sources = aircons.map((a) => {
    const nx = Math.sin(a.rotationY), nz = Math.cos(a.rotationY);
    return { x: a.x + nx * a.size[2] / 2, y: a.y - a.size[1] / 2, z: a.z + nz * a.size[2] / 2, nx, nz };
  });
  const cx = avg(sources.map((s) => s.x)), cz = avg(sources.map((s) => s.z));
  const near = racks.filter((r) => Math.hypot(r.x - cx, r.z - cz) < 6);
  const target = near.length
    ? { x: avg(near.map((r) => r.x)), y: 0.9, z: avg(near.map((r) => r.z)) }
    : { x: cx + avg(sources.map((s) => s.nx)) * 1.5, y: 0.6, z: cz + avg(sources.map((s) => s.nz)) * 1.5 };
  return { sources, target };
}

const avg = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;

/** the camera in front of a rack, looking at its middle (go-to-rack and the tour) */
export function rackOrbit(r: Placed): { th: number; ph: number; r: number; t: { x: number; y: number; z: number } } {
  const h = r.size[1];
  return { th: r.rotationY, ph: 1.2, r: Math.max(2.2, h * 1.5), t: { x: r.x, y: h * 0.55, z: r.z } };
}
