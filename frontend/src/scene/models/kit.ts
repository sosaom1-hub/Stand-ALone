/**
 * Building blocks for procedural device models.
 *
 * A builder adds primitive parts (box, rounded box, cylinder…) tagged with a colour and a bucket. `build()` merges
 * every bucket into ONE mesh with vertex colours, so a whole device costs at most four draw calls:
 *   body   — the shell; its own material so selection can light it up
 *   detail — ports, vents, keys… shared material; hidden when the camera is far away (LOD)
 *   glass  — tinted see-through panels; shared material
 *   led    — the status light; its own material so `setStatus` can recolour it (monitoring, Task 14)
 * Models are centred on the origin, sized to the type box [w, h, d], with the front facing +z.
 */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export type Bucket = "body" | "detail" | "glass" | "led";
/** a colour, or [top, bottom] for a vertical gradient across the part (screens, glossy fronts) */
export type Paint = number | string | readonly [top: number | string, bottom: number | string];
export type Status = "ok" | "warn" | "down" | "nodata" | "maint";

/** Status colours (match the --ok/--warn/--down/--nodata/--maint tokens of the dark theme). */
export const STATUS_COLORS: Record<Status, number> = {
  ok: 0x34d399, warn: 0xfbbf24, down: 0xfb7185, nodata: 0xa3b0c2, maint: 0xb4a5ff,
};

/** Hardware palette shared by all models. */
export const C = {
  chassis: 0x3a414c, shell: 0x353b45, panel: 0x1d2128, port: 0x08090b, metal: 0xaab3bd, steel: 0x6b7480,
  white: 0xe9ebee, offwhite: 0xd5d9de, screen: 0x0e2a42, screenLit: 0x1d5a8a, rubber: 0x121417, green: 0x3ee08f,
  amber: 0xf5b13d, blueLed: 0x4cb8ff, lens: 0x05070a, glass: 0x9cc3df,
  // premium finishes
  graphite: 0x2a2f37, ink: 0x15181d, alu: 0xb9bfc7, aluDark: 0x8e959e, pearl: 0xeef0f2, mist: 0xd9dde2, slate: 0x4a525d,
} as const;

/** a lit screen: deep at the bottom, a little light at the top, like glass catching the room */
export const SCREEN: Paint = [0x2b6ea8, 0x0b1e33];
/** a screen that is off: near black with a faint sheen */
export const SCREEN_OFF: Paint = [0x26303c, 0x0a0d12];

export interface Model {
  group: THREE.Group;
  body: THREE.Mesh;
  detail: THREE.Mesh | null;
  glass: THREE.Mesh | null;
  led: THREE.Mesh | null;
  /** the mesh to raycast for picking */
  pick: THREE.Mesh;
}

const shared = {
  detail: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.35 }),
  glass: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.08, metalness: 0.1, transparent: true,
    opacity: 0.14, depthWrite: false, side: THREE.DoubleSide }),
};

shared.detail.userData["shared"] = shared.glass.userData["shared"] = true; // a floor reload must not dispose them

/** detail and glass, shared by every device (the studio reflections are set on them once) */
export const SHARED_DEVICE_MATERIALS: readonly THREE.MeshStandardMaterial[] = [shared.detail, shared.glass];

type Rot = [number, number, number];
interface Part { geo: THREE.BufferGeometry; bucket: Bucket }

export class Builder {
  private readonly parts: Part[] = [];

  /** add a geometry: rotate, move, paint, file under a bucket */
  add(geo: THREE.BufferGeometry, pos: [number, number, number], color: Paint, bucket: Bucket = "body", rot?: Rot): this {
    const g = geo.index ? geo.toNonIndexed() : geo; // ExtrudeGeometry is non-indexed; merge needs one kind
    if (g !== geo) geo.dispose();
    g.deleteAttribute("uv");
    if (rot) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rot)));
    g.translate(...pos);
    const pos3 = g.getAttribute("position");
    const n = pos3.count;
    const col = new Float32Array(n * 3);
    if (Array.isArray(color)) {
      const [top, bottom] = [new THREE.Color(color[0]), new THREE.Color(color[1])];
      g.computeBoundingBox();
      const lo = g.boundingBox?.min.y ?? 0, span = (g.boundingBox?.max.y ?? 1) - lo || 1;
      const c = new THREE.Color();
      for (let i = 0; i < n; i++) {
        c.copy(bottom).lerp(top, (pos3.getY(i) - lo) / span);
        col.set([c.r, c.g, c.b], i * 3);
      }
    } else {
      const c = new THREE.Color(color as number | string);
      for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    this.parts.push({ geo: g, bucket });
    return this;
  }

  box(w: number, h: number, d: number, pos: [number, number, number], color: Paint, bucket: Bucket = "body", rot?: Rot): this {
    return this.add(new THREE.BoxGeometry(w, h, d), pos, color, bucket, rot);
  }

  /** rounded box; the radius is clamped so it never exceeds half the thinnest side */
  rbox(w: number, h: number, d: number, r: number, pos: [number, number, number], color: Paint, bucket: Bucket = "body", rot?: Rot): this {
    const rr = Math.max(0.0005, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4));
    return this.add(new RoundedBoxGeometry(w, h, d, 2, rr), pos, color, bucket, rot);
  }

  cyl(rTop: number, rBottom: number, h: number, pos: [number, number, number], color: Paint, bucket: Bucket = "body", rot?: Rot, seg = 24): this {
    return this.add(new THREE.CylinderGeometry(rTop, rBottom, h, seg), pos, color, bucket, rot);
  }

  /** lower half of a sphere (a dome hanging down), flattened to `h` */
  dome(r: number, h: number, pos: [number, number, number], color: Paint, bucket: Bucket = "body"): this {
    const g = new THREE.SphereGeometry(r, 24, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
    g.scale(1, h / r, 1);
    return this.add(g, pos, color, bucket);
  }

  torus(radius: number, tube: number, pos: [number, number, number], color: Paint, bucket: Bucket = "body", rot?: Rot): this {
    return this.add(new THREE.TorusGeometry(radius, tube, 6, 32), pos, color, bucket, rot);
  }

  /** a prism from a 2D outline in the (z, y) plane, `w` wide along x — wedges, sloped fronts */
  prism(outline: [z: number, y: number][], w: number, color: Paint, bucket: Bucket = "body"): this {
    const shape = new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(z, y)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false });
    // shape x → world z, shape y → world y, extrusion → world −x (a proper rotation, so faces stay outward)
    g.applyMatrix4(new THREE.Matrix4().set(0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1));
    g.translate(w / 2, 0, 0);
    return this.add(g, [0, 0, 0], color, bucket);
  }

  /** a grid of small boxes on a face (ports, keys, drive bays) */
  grid(cols: number, rows: number, cell: [w: number, h: number, d: number], gap: [x: number, y: number],
       center: [number, number, number], color: Paint, bucket: Bucket = "detail"): this {
    const [cw, ch, cd] = cell;
    const totalW = cols * cw + (cols - 1) * gap[0];
    const totalH = rows * ch + (rows - 1) * gap[1];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        this.box(cw, ch, cd, [center[0] - totalW / 2 + cw / 2 + c * (cw + gap[0]),
          center[1] + totalH / 2 - ch / 2 - r * (ch + gap[1]), center[2]], color, bucket);
      }
    }
    return this;
  }

  build(opts: { pickGlass?: boolean } = {}): Model {
    const by = (b: Bucket) => this.parts.filter((p) => p.bucket === b).map((p) => p.geo);
    const mesh = (b: Bucket, material: THREE.Material): THREE.Mesh | null => {
      const geos = by(b);
      if (!geos.length) return null;
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) throw new Error(`could not merge ${b}`);
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      const m = new THREE.Mesh(merged, material);
      m.name = b;
      return m;
    };
    const body = mesh("body", new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.25 }));
    if (!body) throw new Error("a model needs a body");
    const detail = mesh("detail", shared.detail);
    const glass = mesh("glass", shared.glass);
    const led = mesh("led", new THREE.MeshBasicMaterial({ color: STATUS_COLORS.nodata, toneMapped: false }));
    body.castShadow = true;
    body.receiveShadow = true;
    if (glass) glass.renderOrder = 3;
    const group = new THREE.Group();
    group.add(...[body, detail, glass, led].filter((m): m is THREE.Mesh => m !== null));
    return { group, body, detail, glass, led, pick: opts.pickGlass && glass ? glass : body };
  }
}

/** show or hide small detail (ports, vents, keys) — off when the camera is far away */
export function setDetail(m: Model, on: boolean): void {
  if (m.detail) m.detail.visible = on;
}

/** recolour the status LED */
export function setStatus(m: Model, s: Status): void {
  if (m.led) (m.led.material as THREE.MeshBasicMaterial).color.setHex(STATUS_COLORS[s]);
}
