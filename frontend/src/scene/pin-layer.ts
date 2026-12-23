/**
 * Every device pin in one draw call (P6.14b budget). A pin is a round, screen-sized badge with the
 * type's icon. The badges live in one texture atlas (a tile per icon and colour, shared by every floor), and
 * all pins are one InstancedMesh of camera-facing quads drawn the way a non-attenuated sprite is.
 *
 * Each pin keeps a sprite: clicks raycast it, the drag moves it, the highlight scales it, "labels off" hides it.
 * The sprite itself is never drawn (`material.visible = false`); `sync` copies it into its instance.
 *
 * Pins that would cover each other on screen (gear on the same desk) fan out into a small grid around where they
 * stood, recomputed each frame from the camera. The sprite's `center` moves with its badge so clicks still land.
 * A bigger pile (zoomed out) becomes one badge with a count instead; clicking it zooms in (see floor-scene).
 */
import * as THREE from "three";
import type { IconName } from "../ui/kit/icon";
import { iconUrl } from "./labels";

const TILE = 128;
const COLS = 8;
/** the size of an unselected pin; the spread is laid out in these units */
const BASE = 0.045;
/** badges closer than this (in pin sizes) overlap; the drawn circle is ~0.9 of the tile */
const TOUCH = 0.92;
/** distance between neighbours once spread (in pin sizes) */
const GAP = 1.0;
/** a pile of more pins than this becomes one badge with a count */
export const MAX_SPREAD = 4;

/** the badges drawn so far, by "icon|colour|ring" — grows (and redraws) when full */
class Atlas {
  private canvas = document.createElement("canvas");
  private readonly keys: string[] = [];
  private readonly images = new Map<string, HTMLImageElement>();
  texture = this.newTexture();
  private readonly waiting = new Set<() => void>();

  constructor() { this.canvas.width = COLS * TILE; this.canvas.height = COLS * TILE; }

  private newTexture(): THREE.CanvasTexture {
    const t = new THREE.CanvasTexture(this.canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.generateMipmaps = false; // mip levels would bleed neighbouring tiles into each other
    t.minFilter = THREE.LinearFilter;
    t.userData["shared"] = true;
    return t;
  }

  get rows(): number { return this.canvas.height / TILE; }

  /** the tile of a badge, drawn on first use; `onReady` runs once its icon has loaded */
  tile(icon: IconName, color: string, ring: string, onReady?: () => void): number {
    const key = `${icon}|${color}|${ring}`;
    let i = this.keys.indexOf(key);
    if (i >= 0) return i;
    i = this.keys.push(key) - 1;
    if (i >= COLS * this.rows) this.grow();
    else this.draw(i);
    if (onReady) this.waiting.add(onReady);
    return i;
  }

  private grow(): void {
    const old = this.texture;
    this.canvas = document.createElement("canvas");
    this.canvas.width = COLS * TILE;
    this.canvas.height = Math.ceil(this.keys.length / COLS) * 2 * TILE;
    this.texture = this.newTexture();
    old.dispose();
    this.keys.forEach((_, i) => this.draw(i));
  }

  private draw(i: number): void {
    const x = this.canvas.getContext("2d");
    const key = this.keys[i];
    if (!x || !key) return; // no canvas (tests): the tile just stays blank
    const [icon, color, ring] = key.split("|") as [IconName, string, string];
    const ox = (i % COLS) * TILE, oy = Math.floor(i / COLS) * TILE;
    x.clearRect(ox, oy, TILE, TILE);
    x.beginPath(); x.arc(ox + 64, oy + 64, 58, 0, Math.PI * 2); x.fillStyle = ring; x.fill();
    x.beginPath(); x.arc(ox + 64, oy + 64, 48, 0, Math.PI * 2); x.fillStyle = color; x.fill();
    if (icon.startsWith("#")) { // a pile's count
      const text = icon.slice(1);
      x.fillStyle = "#ffffff";
      x.font = `700 ${text.length > 2 ? 34 : 44}px system-ui, sans-serif`;
      x.textAlign = "center";
      x.textBaseline = "middle";
      x.fillText(text, ox + 64, oy + 67);
      this.texture.needsUpdate = true;
      return;
    }
    const done = this.images.get(key);
    if (done?.complete && done.naturalWidth) { x.drawImage(done, ox + 32, oy + 32, 64, 64); this.texture.needsUpdate = true; return; }
    const img = done ?? new Image();
    this.images.set(key, img);
    img.onload = () => {
      const at = this.keys.indexOf(key);
      const c = this.canvas.getContext("2d");
      c?.drawImage(img, (at % COLS) * TILE + 32, Math.floor(at / COLS) * TILE + 32, 64, 64);
      this.texture.needsUpdate = true;
      for (const f of this.waiting) f();
    };
    if (!done) img.src = iconUrl(icon, "#ffffff");
    this.texture.needsUpdate = true;
  }

  /** the tile of a pile's count badge */
  countTile(n: number, ring: string): number {
    return this.tile(`#${n > 99 ? "99+" : n}` as IconName, STACK_FILL, ring);
  }

  /** the uv rectangle of tile i: [u0, v0, du, dv] (the canvas is flipped into the texture) */
  uv(i: number): [number, number, number, number] {
    const du = 1 / COLS, dv = 1 / this.rows;
    return [(i % COLS) * du, 1 - (Math.floor(i / COLS) + 1) * dv, du, dv];
  }
}

const atlas = new Atlas();
/** the fill of a count badge: dark slate, reads on both themes and differs from every type colour */
const STACK_FILL = "#334155";

/** A pin's sprite: what clicks, drags and highlights act on. It is drawn by the pin layer, never by itself. */
export function pinSprite(icon: IconName, color: string): THREE.Sprite {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ visible: false, sizeAttenuation: false }));
  s.scale.set(BASE, BASE, 1);
  s.userData["pin"] = { icon, color };
  return s;
}

/** where the pins go on screen: each pin's shift, and the piles that became one count badge */
export interface PinLayout {
  shift: [number, number][];
  /** each pile: its members (input order); the first is the one drawn, as the count */
  stacks: number[][];
}

/**
 * Spread overlapping points (in pin sizes, y up) apart. Points that touch, directly or through each other, form
 * a group. A group of up to `MAX_SPREAD` becomes a compact grid centred where the group was (top row first, left
 * to right, so each pin keeps roughly its place); a bigger group becomes one pile drawn at its centre. Groups
 * that touch once laid out merge and are laid out again.
 */
export function layoutPins(points: readonly (readonly [number, number])[]): PinLayout {
  const n = points.length;
  const group = points.map((_, i) => i);
  const find = (i: number): number => { while (group[i] !== i) i = group[i] = group[group[i] ?? i] ?? i; return i; };
  const px = (i: number) => points[i]?.[0] ?? 0, py = (i: number) => points[i]?.[1] ?? 0;
  let at = points.map(([x, y]) => [x, y] as [number, number]);
  let stacks: number[][] = [];
  for (let round = 0; round < 8; round++) {
    let merged = false;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = at[i], b = at[j];
        if (!a || !b || Math.hypot(a[0] - b[0], a[1] - b[1]) >= TOUCH) continue;
        const gi = find(i), gj = find(j);
        if (gi !== gj) { group[Math.max(gi, gj)] = Math.min(gi, gj); merged = true; }
      }
    }
    if (!merged) break;
    const members = new Map<number, number[]>();
    for (let i = 0; i < n; i++) { const g = find(i); members.set(g, [...(members.get(g) ?? []), i]); }
    at = points.map(([x, y]) => [x, y] as [number, number]);
    stacks = [];
    for (const idx of members.values()) {
      if (idx.length < 2) continue;
      const cx = idx.reduce((t, i) => t + px(i), 0) / idx.length;
      const cy = idx.reduce((t, i) => t + py(i), 0) / idx.length;
      if (idx.length > MAX_SPREAD) {
        stacks.push(idx);
        for (const i of idx) at[i] = [cx, cy]; // all on one spot: anything they touch joins the pile
        continue;
      }
      const span = (f: (i: number) => number) => Math.max(...idx.map(f)) - Math.min(...idx.map(f));
      const wide = Math.ceil(Math.sqrt(idx.length)), narrow = Math.ceil(idx.length / wide);
      const cols = span(py) > span(px) ? narrow : wide, rows = Math.ceil(idx.length / cols); // a tall pile stays tall
      // top to bottom, then each row left to right (ties: the original order, so the layout does not flicker)
      const byY = [...idx].sort((a, b) => py(b) - py(a) || a - b);
      for (let r = 0; r < rows; r++) {
        const row = byY.slice(r * cols, (r + 1) * cols).sort((a, b) => px(a) - px(b) || a - b);
        row.forEach((i, c) => {
          at[i] = [cx + (c - (row.length - 1) / 2) * GAP, cy + ((rows - 1) / 2 - r) * GAP];
        });
      }
    }
  }
  return { shift: at.map(([x, y], i) => [x - px(i), y - py(i)]), stacks };
}

const VERTEX = /* glsl */ `
attribute vec4 aTile;
attribute vec2 aShift;
varying vec2 vUv;
void main() {
  vec4 mv = modelViewMatrix * vec4(instanceMatrix[3].xyz, 1.0);
  float s = length(instanceMatrix[0].xyz);
  mv.xy += (position.xy + aShift) * s * -mv.z; // a sprite that keeps its size on screen (sizeAttenuation: false)
  gl_Position = projectionMatrix * mv;
  vUv = aTile.xy + uv * aTile.zw;
}`;
const FRAGMENT = /* glsl */ `
uniform sampler2D map;
varying vec2 vUv;
void main() {
  vec4 c = texture2D(map, vUv);
  if (c.a < 0.01) discard;
  gl_FragColor = c;
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** all zeros: the instance collapses to nothing and is not drawn */
const ZERO = new THREE.Matrix4().set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);

export class PinLayer {
  readonly mesh: THREE.InstancedMesh;
  private readonly sprites: THREE.Sprite[];
  private readonly tileOf: number[];
  private readonly material: THREE.ShaderMaterial;
  private readonly map: THREE.IUniform<THREE.Texture> = { value: atlas.texture };
  private readonly m = new THREE.Matrix4();
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly view = new THREE.Vector3();

  private readonly ring: string;
  /** the badges drawn in the last `sync` with a camera: world point, size and spread shift (for `screenRects`) */
  private badges: { world: THREE.Vector3; s: number; dx: number; dy: number }[] = [];

  constructor(sprites: readonly THREE.Sprite[], ring: string, onReady?: () => void) {
    this.ring = ring;
    this.sprites = [...sprites];
    this.tileOf = this.sprites.map((sp) => {
      const pin = sp.userData["pin"] as { icon: IconName; color: string };
      return atlas.tile(pin.icon, pin.color, ring, onReady);
    });
    this.material = new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true,
      depthTest: false, depthWrite: false, uniforms: { map: this.map } });
    const quad = new THREE.PlaneGeometry(1, 1);
    quad.setAttribute("aTile", new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, this.sprites.length) * 4), 4));
    quad.setAttribute("aShift", new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, this.sprites.length) * 2), 2));
    this.mesh = new THREE.InstancedMesh(quad, this.material, Math.max(1, this.sprites.length));
    this.mesh.count = this.sprites.length;
    this.mesh.name = "pins";
    this.mesh.renderOrder = 20; // above everything, like the sprites were
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }

  /** which atlas tile each pin uses (tests) */
  tiles(): number[] { return [...this.tileOf]; }

  /**
   * copy each sprite's place, size and visibility into its instance; `rootInverse` maps world to the mesh's space.
   * With a camera, pins that overlap on screen are spread apart or piled into a count (see `layoutPins`).
   * A pile's drawn sprite gets `userData.stack` (how many, and the world point to zoom to); the others in it get
   * `userData.stacked` so clicks skip them.
   */
  sync(rootInverse: THREE.Matrix4, camera?: THREE.Camera): void {
    const tile = this.mesh.geometry.getAttribute("aTile") as THREE.InstancedBufferAttribute;
    const shift = this.mesh.geometry.getAttribute("aShift") as THREE.InstancedBufferAttribute;
    this.map.value = atlas.texture; // the atlas may have grown
    const drawn: number[] = [];
    const onScreen: [number, number][] = [];
    const world: THREE.Vector3[] = [];
    this.sprites.forEach((sp, i) => {
      let shown = sp.visible;
      for (let o = sp.parent; o && shown; o = o.parent) shown = o.visible;
      sp.center.set(0.5, 0.5);
      delete sp.userData["stack"];
      delete sp.userData["stacked"];
      shift.setXY(i, 0, 0);
      if (!shown) { this.mesh.setMatrixAt(i, ZERO); return; }
      sp.matrixWorld.decompose(this.p, this.q, this.s);
      if (camera) {
        const v = this.view.copy(this.p).applyMatrix4(camera.matrixWorldInverse);
        if (v.z < 0) { drawn.push(i); onScreen.push([v.x / (-v.z * BASE), v.y / (-v.z * BASE)]); world.push(this.p.clone()); }
      }
      this.p.applyMatrix4(rootInverse);
      this.mesh.setMatrixAt(i, this.m.compose(this.p, this.q.identity(), this.s.set(sp.scale.x, sp.scale.x, sp.scale.x)));
      const [u, v, du, dv] = atlas.uv(this.tileOf[i] ?? 0);
      tile.setXYZW(i, u, v, du, dv);
    });
    const { shift: moved, stacks } = layoutPins(onScreen);
    moved.forEach(([dx, dy], k) => {
      const i = drawn[k], sp = i === undefined ? undefined : this.sprites[i];
      if (i === undefined || !sp || (dx === 0 && dy === 0)) return;
      const own = BASE / (sp.scale.x || BASE); // the shift is in base pin sizes; a selected pin is bigger
      shift.setXY(i, dx * own, dy * own);
      sp.center.set(0.5 - dx * own, 0.5 - dy * own); // raycasting follows the badge
    });
    for (const pile of stacks) {
      const [first, ...others] = pile;
      const head = first === undefined ? undefined : drawn[first];
      const sp = head === undefined ? undefined : this.sprites[head];
      if (first === undefined || head === undefined || !sp) continue;
      const centre = new THREE.Vector3();
      for (const k of pile) centre.add(world[k] ?? centre);
      sp.userData["stack"] = { count: pile.length, at: centre.divideScalar(pile.length) };
      const [u, v, du, dv] = atlas.uv(atlas.countTile(pile.length, this.ring));
      tile.setXYZW(head, u, v, du, dv);
      // a pile badge keeps the plain size even when one of its pins is selected or hovered
      this.mesh.getMatrixAt(head, this.m);
      this.m.decompose(this.p, this.q, this.s);
      this.mesh.setMatrixAt(head, this.m.compose(this.p, this.q, this.s.setScalar(BASE)));
      const [dx, dy] = moved[first] ?? [0, 0];
      shift.setXY(head, dx, dy);
      const own = BASE / (sp.scale.x || BASE);
      sp.center.set(0.5 - dx * own, 0.5 - dy * own);
      const rest = others.map((k) => drawn[k] ?? -1);
      for (const i of rest) {
        this.mesh.setMatrixAt(i, ZERO);
        const other = this.sprites[i];
        if (other) other.userData["stacked"] = true;
      }
    }
    this.badges = [];
    drawn.forEach((i, k) => {
      const sp = this.sprites[i], at = world[k];
      if (!sp || !at || sp.userData["stacked"]) return;
      this.mesh.getMatrixAt(i, this.m);
      this.badges.push({ world: at, s: this.s.setFromMatrixScale(this.m).x, dx: shift.getX(i), dy: shift.getY(i) });
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    tile.needsUpdate = true;
    shift.needsUpdate = true;
  }

  /**
   * where each badge drawn by the last `sync` sits on a `w`×`h` px canvas: [left, top, right, bottom]. Same maths
   * as the vertex shader: the offset is in view units scaled by -z, so on screen it is projection × offset.
   */
  screenRects(camera: THREE.PerspectiveCamera, w: number, h: number): [number, number, number, number][] {
    const e = camera.projectionMatrix.elements, p0 = e[0] ?? 1, p5 = e[5] ?? 1;
    const v = new THREE.Vector3();
    const out: [number, number, number, number][] = [];
    for (const b of this.badges) {
      v.copy(b.world).project(camera);
      if (v.z > 1 || v.z < -1) continue;
      const cx = v.x + p0 * b.dx * b.s, cy = v.y + p5 * b.dy * b.s;
      const hx = 0.45 * b.s * p0, hy = 0.45 * b.s * p5; // the drawn circle is ~0.9 of the quad
      out.push([((cx - hx + 1) / 2) * w, ((1 - cy - hy) / 2) * h, ((cx + hx + 1) / 2) * w, ((1 - cy + hy) / 2) * h]);
    }
    return out;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.mesh.dispose();
  }
}
