/**
 * Three.js view of one floor: orbit camera with damping (maths in ./camera.ts), procedural device models
 * (./models), soft shadows, raycast picking, label sprites and edit-mode dragging.
 * Data comes in as plain objects; all geometry maths lives in lib/plan3d.ts and the model builders (unit-tested).
 */
import * as THREE from "three";
import type { AssetType, FloorDetail } from "../api/types";
import { clampToFloor, fromWorld, snap } from "../lib/edit";
import { mountOnDrop, surfaceAt, SURFACE_KINDS } from "../lib/surface";
import { assetTransforms, roomLabelAt, rotationY, toWorld, type Transform } from "../lib/plan3d";
import { type Orbit, type Vec3, clampOrbit, isTyping, keyAction, panBy, wheelIntent, zoomToward } from "./camera";
import { typeIcon } from "../lib/icons";
import { type Placed, airSetup, createAirflow, rackOrbit } from "./airflow";
import { makeRackLabel } from "./rack-labels";
import { makeLabel, type LabelColors } from "./labels";
import { type Box, PRIORITY, declutter } from "./declutter";
import { STATUS_COLORS, type Model, type Status, buildModel } from "./models";
import { sharedModel } from "./models/shared";
import { DeviceBatch } from "./device-batch";
import { PinLayer, pinSprite } from "./pin-layer";
import { DUR, Tweens, easeInOut, easeOut, settled, shortestAngle } from "./tween";
import { buildFixture } from "./models/fixtures";
import { byId } from "./decor/catalog";
import { DECOR_MIME } from "../lib/decor-place";
import { modelFor } from "../lib/device-model";
import { ENV_INTENSITY, shine, shineShared, studioEnvironment } from "./environment";
import { DECOR_MATERIAL, decorGeometry } from "./decor/geometry";
import { type DecorItem, type DecorLayer, buildDecorLayer } from "./decor/layer";

export type ViewName = "all" | "top";
interface Handlers {
  onPick: (assetId: string | null) => void;
  /** edit mode: a top-level item was dragged to plan coordinates (metres, snapped, on the floor) */
  onMove?: (assetId: string, x: number, y: number) => void;
  /** edit mode: an asset type chip was dropped on the floor */
  onDropType?: (typeCode: string, x: number, y: number) => void;
  /** edit mode: a decor item (or catalog desk/cabinet) was clicked; null = clicked elsewhere */
  onPickDecor?: (fixtureId: string | null) => void;
  /** edit mode: a placed decor item is being dragged to plan point (x, y); `drop` when let go */
  onMoveDecor?: (fixtureId: string, x: number, y: number, drop: boolean) => void;
  /** someone touched the scene (pointer, wheel or a camera key): the rack tour stops */
  onUserInput?: () => void;
}

/**
 * What is being dragged over the floor: a decor model or, with `device`, an asset type (P6.15).
 * Plan metres; `z` = height of its bottom; `bad` = it would stand in a wall.
 */
export interface DecorGhost {
  model: string; size: [number, number, number]; x: number; y: number; z: number; rotation_deg: number; bad: boolean; device?: boolean;
}
const deviceGhosts = new Map<string, THREE.BufferGeometry>();
/** the body shape of a device type at a size, built once (the ghost needs no ports or lights) */
function deviceGhostGeometry(code: string, size: [number, number, number]): THREE.BufferGeometry {
  const key = `${code}|${size.join("x")}`;
  const hit = deviceGhosts.get(key);
  if (hit) return hit;
  const m = buildModel(code, size, "#888888");
  const g = m.body.geometry;
  m.group.traverse((o) => { const x = o as THREE.Mesh; if (x.geometry && x.geometry !== g) x.geometry.dispose(); });
  for (const own of [m.body, m.led]) (own?.material as THREE.Material | undefined)?.dispose();
  g.userData["shared"] = true;
  deviceGhosts.set(key, g);
  return g;
}
const GHOST_OK = 0x3eaee3, GHOST_BAD = 0xe5484d;

interface Palette {
  bg: number; floor: number; grid: number; gridOpacity: number; roomOpacity: number;
  wall: number; glass: number; partition: number; desk: number; cabinet: number; door: number;
  sky: number; ground: number; hemi: number; sun: number; accent: number; label: LabelColors;
}
/** Scene colours follow the design tokens (styles/tokens.css): canvas background, accent-blue accent. */
const PALETTES: Record<"dark" | "light", Palette> = {
  dark: { bg: 0x0a0e14, floor: 0x262d38, grid: 0x5c6d85, gridOpacity: 0.28, roomOpacity: 0.2,
    wall: 0xb9c2ce, glass: 0x8fb3d1, partition: 0x8796aa, desk: 0xa9845a, cabinet: 0x58606b, door: 0x7a5432,
    sky: 0xdde8f5, ground: 0x1b2330, hemi: 1.5, sun: 2.4, accent: 0x3eaee3,
    label: { bg: "rgba(15,21,29,.92)", fg: "#e7edf4", sub: "#98a6b8", line: "rgba(92,109,133,.6)" } },
  light: { bg: 0xeef1f5, floor: 0xd3d9e1, grid: 0x768396, gridOpacity: 0.3, roomOpacity: 0.45,
    wall: 0x9aa6b5, glass: 0x6f97bf, partition: 0x6b7787, desk: 0xb98d55, cabinet: 0x7b8592, door: 0x8b5e34,
    sky: 0xffffff, ground: 0xaeb8c6, hemi: 1.8, sun: 2.2, accent: 0x0a5598,
    label: { bg: "rgba(255,255,255,.96)", fg: "#0e1724", sub: "#4a586b", line: "rgba(118,131,150,.5)" } },
};
/** fixtures you can see through, so equipment behind them stays visible */
const SEE_THROUGH: Record<string, number> = { wall: 0.3, glass_wall: 0.2, window: 0.28, partition: 0.42, column: 0.9, door: 0.9 };
/** beyond this distance (metres) ports, vents and keys are hidden */
const LOD_M = 9;
/** how far a dragged item floats above where it would land (metres) */
const LIFT = 0.06;

interface Pickable { id: string; mesh: THREE.Mesh; mats: THREE.MeshStandardMaterial[]; baseScale: number }

export class FloorScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(45, 1, 0.05, 300);
  private readonly root = new THREE.Group();
  private readonly hemi = new THREE.HemisphereLight(0xffffff, 0x222222, 1.5);
  private readonly sun = new THREE.DirectionalLight(0xffffff, 2.4);
  private readonly ray = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly pointers = new Map<number, [number, number]>();
  private readonly tip: HTMLDivElement;
  private readonly resizeObs: ResizeObserver;
  private readonly pickables = new Map<string, Pickable>();
  private decor: DecorLayer | null = null;
  private decorVisible = true;
  /** catalog desks/cabinets by fixture id (decor proper is found through the instanced layer) */
  private readonly catalogMeshes = new Map<THREE.Object3D, string>();
  private ghost: THREE.Mesh | null = null;
  private readonly ghostMat = new THREE.MeshStandardMaterial({ color: GHOST_OK, transparent: true, opacity: 0.55, depthWrite: false,
    emissive: GHOST_OK, emissiveIntensity: 0.25 });
  private decorSel: string | null = null;
  private env: THREE.Texture | null = null;
  private envIntensity: number = ENV_INTENSITY.dark;
  private readonly labels: THREE.Sprite[] = [];
  /** name labels that step aside when they would cover a pin or a more important label (declutter.ts) */
  private readonly named: { sprite: THREE.Sprite; priority: number }[] = [];
  /** device models by asset id (LOD, status LEDs), which items are racks, and what rack each item is in */
  private readonly models = new Map<string, Model>();
  private readonly rackIds = new Set<string>();
  private readonly parentOf = new Map<string, string>();
  private shadows = true;
  private frame = 0;
  private readonly markers = new Map<string, THREE.Sprite>();
  /** P6.14b: devices and their pins are drawn instanced; these copy each device's current state in, per frame */
  private batch: DeviceBatch | null = null;
  private pins: PinLayer | null = null;
  /** level of detail per device: near enough for ports and vents */
  private readonly detailNear = new Map<string, boolean>();
  private readonly rootInverse = new THREE.Matrix4();
  /** root-level objects that can be dragged in edit mode (devices on the floor and racks) */
  private readonly movable = new Map<string, THREE.Object3D>();
  private editMode = false;
  private drag: {
    id: string; obj: THREE.Object3D; off: THREE.Vector3; start: THREE.Vector3;
    /** half the item's height, its current mount, and whether it may stand on a desk */
    half: number; mount: string | null; onDesks: boolean;
  } | null = null;
  /** a placed decor item being dragged: its id and where it sits relative to the pointer (plan metres) */
  private decorDrag: { id: string; dx: number; dy: number } | null = null;
  /** desk and cabinet tops by fixture id, lit up while something is dragged over them */
  private readonly surfaces = new Map<string, THREE.Mesh>();
  private litSurface: string | null = null;
  private readonly halfHeights = new Map<string, number>();
  private readonly floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private palette = PALETTES.dark;
  private model: { detail: FloorDetail; types: Map<string, AssetType> } | null = null;
  private selected: string | null = null;
  private hovered: string | null = null;
  /** the far ends of the open device's cables: a softer glow than the selection */
  private marked = new Set<string>();
  private showLabels = true;
  private moved = 0;
  private pinch = 0;
  /** what the current single-pointer drag does: rotate (left), pan (right/middle/Shift+left) */
  private gesture: "rotate" | "pan" = "rotate";
  /** a wheel gesture keeps its first classification until the wheel has been still for a moment */
  private wheelLatch: { intent: "zoom" | "pan"; at: number } | null = null;
  private readonly onKey = (e: KeyboardEvent): void => this.key(e);
  private raf = 0;
  private last = 0;
  private readonly reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  /** every animation runs on this one clock; frames are drawn only while something moves */
  private readonly tw = new Tweens(this.reduceMotion);
  private dirty = true;
  /** cold air from the A/C units; off with reduced motion */
  private airflow: ReturnType<typeof createAirflow> | null = null;
  private airCentre = new THREE.Sphere();
  private effects = !this.reduceMotion;
  private heat: Map<string, string> | null = null;
  private readonly frustum = new THREE.Frustum();
  private readonly lookAt = new THREE.Vector3(Infinity, 0, 0);
  private frames = 0;
  /** how high a dragged item floats (animated in on pick-up, out on drop) */
  private lift = 0;
  /** an item just dropped: when the floor reloads under it, it settles instead of jumping */
  private settling: { id: string; until: number } | null = null;
  // camera: current (v) and goal (g), spherical around a target
  private readonly v = { th: 0.5, ph: 0.9, r: 30, t: new THREE.Vector3() };
  private readonly g = { th: 0.5, ph: 0.9, r: 30, t: new THREE.Vector3() };
  private readonly canvas: HTMLCanvasElement;

  constructor(private readonly host: HTMLElement, private readonly handlers: Handlers) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true }); // throws when WebGL is unavailable
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.canvas = this.renderer.domElement;
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute("aria-label",
      "ผังชั้นแบบ 3 มิติ ลากซ้ายเพื่อหมุน ลากขวาหรือ Shift+ลากเพื่อเลื่อน ล้อเมาส์ซูม ดับเบิลคลิกเพื่อโฟกัส W A S D เลื่อน Q E หมุน F รีเซ็ตมุมมอง");
    this.tip = document.createElement("div");
    this.tip.className = "tip";
    host.append(this.canvas, this.tip);

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.hemi, this.sun, this.sun.target, this.root);
    this.env = studioEnvironment(this.renderer); // soft reflections, on devices and decor only (the room keeps its look)
    shineShared(this.env, ENV_INTENSITY.dark);
    this.bindInput();
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(host);
    this.resize();
    this.raf = requestAnimationFrame(this.loop);
  }

  // ---------------------------------------------------------------- public API

  load(detail: FloorDetail, types: Map<string, AssetType>): void {
    const first = this.model === null || this.model.detail.floor.id !== detail.floor.id;
    this.model = { detail, types };
    this.build(!first);
    if (first) {
      this.view("all", true);
    }
    this.paint(true);
  }

  /** Light up these devices (the drawer's "การเชื่อมต่อ" tab); [] puts them back. */
  setMarked(assetIds: string[]): void {
    this.marked = new Set(assetIds);
    this.paint();
  }

  get markedIds(): string[] { return [...this.marked]; }

  select(assetId: string | null, focus = true): void {
    this.selected = assetId;
    this.paint();
    if (assetId && focus) {
      const p = this.pickables.get(assetId);
      if (p) {
        const pos = new THREE.Vector3();
        p.mesh.getWorldPosition(pos);
        this.goto({ th: this.g.th, ph: 1.05, r: 3.2, t: pos });
      }
    }
  }

  view(name: ViewName, instant = false): void {
    if (!this.model) return;
    const f = this.model.detail.floor;
    const span = Math.max(f.width_m, f.depth_m);
    if (name === "top") this.goto({ th: 0, ph: 0.12, r: span * 1.25, t: new THREE.Vector3() }, instant);
    else this.goto({ th: 0.45, ph: 0.95, r: span * 1.15, t: new THREE.Vector3(0, 0.6, 0) }, instant);
  }

  zoom(dir: 1 | -1): void {
    this.g.r *= 1 + 0.2 * dir;
    this.clamp();
  }

  /** Where the camera is heading (the goal of the damped motion). Used by tests and for debugging. */
  cameraState(): Orbit {
    return { th: this.g.th, ph: this.g.ph, r: this.g.r, t: { x: this.g.t.x, y: this.g.t.y, z: this.g.t.z } };
  }

  setEditMode(on: boolean): void {
    this.editMode = on;
    this.drag = null;
    this.decorDrag = null;
    this.dirty = true;
    this.canvas.style.cursor = "";
  }

  /** plan coordinates (snapped, clamped to the floor) under a screen point, or null if off the floor */
  floorPointAt(clientX: number, clientY: number): { x: number; y: number } | null {
    if (!this.model) return null;
    const hitPt = this.planeHit(clientX, clientY);
    if (!hitPt) return null;
    const f = this.model.detail.floor;
    const p = fromWorld(f, hitPt.x, hitPt.z);
    return clampToFloor(f, snap(p.x), snap(p.y));
  }

  /** fly to the front of a rack (go-to-rack buttons and the tour). False if it is not on this floor. */
  focusRack(id: string): boolean {
    const o = this.movable.get(id);
    const half = this.halfHeights.get(id);
    if (!o || half === undefined || !this.rackIds.has(id)) return false;
    const v = rackOrbit({ x: o.position.x, y: o.position.y, z: o.position.z, size: [0, half * 2, 0], rotationY: o.rotation.y });
    this.goto({ th: v.th, ph: v.ph, r: v.r, t: new THREE.Vector3(v.t.x, v.t.y, v.t.z) });
    return true;
  }

  /** the cold-air effect: on by default, never with reduced motion */
  setEffects(on: boolean): void {
    this.effects = on && !this.reduceMotion;
    if (this.airflow) this.airflow.points.visible = this.effects;
    this.dirty = true;
  }

  /** heat mode: a colour per device, or null to show the models as they are */
  setHeat(colors: Map<string, string> | null): void {
    this.heat = colors;
    this.batch?.setTint(colors);
    this.dirty = true;
  }

  hasAirflow(): boolean {
    return this.airflow !== null;
  }

  setLabels(on: boolean): void {
    this.showLabels = on;
    for (const l of this.labels) l.visible = on;
    this.dirty = true;
  }

  setTheme(theme: "dark" | "light"): void {
    this.palette = PALETTES[theme];
    this.envIntensity = ENV_INTENSITY[theme];
    shineShared(this.env, this.envIntensity);
    if (this.model) this.build();
    this.paint(true);
  }

  /** soft shadows on/off (they cost a second render pass) */
  setShadows(on: boolean): void {
    this.shadows = on;
    this.renderer.shadowMap.enabled = on;
    this.sun.castShadow = on;
    this.root.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      for (const m of Array.isArray(mat) ? mat : mat ? [mat] : []) m.needsUpdate = true;
    });
    this.dirty = true;
  }

  /** colour a device's status light (monitoring, Task 14) */
  setStatus(assetId: string, status: Status): void {
    const led = this.models.get(assetId)?.led?.material;
    if (!(led instanceof THREE.MeshBasicMaterial)) return;
    const from = led.color.clone();
    const to = new THREE.Color(STATUS_COLORS[status]);
    if (from.equals(to)) return;
    this.tw.to(`led:${assetId}`, [from.r, from.g, from.b], [to.r, to.g, to.b], DUR.quick,
      ([r, g, b]) => { led.color.setRGB(r ?? 0, g ?? 0, b ?? 0); }); // crossfade, not a blink
    this.dirty = true;
  }

  /** test hook: frames actually drawn so far (the scene idles when nothing moves) */
  frameCount(): number {
    return this.frames;
  }

  /** "ซ่อนของแต่ง": equipment only */
  setDecorVisible(on: boolean): void {
    this.decorVisible = on;
    this.decor?.setVisible(on);
    for (const m of this.catalogMeshes.keys()) m.visible = on;
    this.dirty = true;
  }

  /** Show (or move, or hide with null) the see-through preview of a catalog item under the pointer. */
  setGhost(g: DecorGhost | null): void {
    if (!g || !this.model) { this.removeGhost(); return; }
    const geo = g.device ? deviceGhostGeometry(g.model, g.size) : decorGeometry(g.model, g.size, null);
    if (!this.ghost) {
      this.ghost = new THREE.Mesh(geo, this.ghostMat);
      this.ghost.renderOrder = 3;
      this.scene.add(this.ghost);
    }
    this.ghost.geometry = geo;
    const w = toWorld(this.model.detail.floor, g.x, g.y);
    this.tw.cancel("ghost");
    this.ghost.position.set(w.x, g.z + g.size[1] / 2 + LIFT * 2, w.z);
    this.ghost.rotation.y = rotationY(g.rotation_deg);
    const c = g.bad ? GHOST_BAD : GHOST_OK;
    this.ghostMat.color.setHex(c);
    this.ghostMat.emissive.setHex(c);
    this.dirty = true;
  }

  /** the item was put down: the ghost settles onto the floor, and goes when the floor reloads */
  dropGhost(): void {
    const gm = this.ghost;
    if (!gm) return;
    const top = gm.position.y;
    this.tw.to("ghost", [top], [top - LIFT * 2], DUR.move, ([v]) => { gm.position.y = v ?? top; }, easeOut);
  }

  private removeGhost(): void {
    if (!this.ghost) return;
    this.tw.cancel("ghost");
    this.ghost.removeFromParent();
    this.ghost = null; // the geometry is the shared catalog one
    this.dirty = true;
  }

  /** Outline a decor item chosen in edit mode (null clears). */
  selectDecor(fixtureId: string | null): void {
    this.decorSel = fixtureId;
    this.root.getObjectByName("decor-sel")?.removeFromParent();
    const x = fixtureId ? this.model?.detail.fixtures.find((f) => f.id === fixtureId) : undefined;
    if (x && this.model) {
      const w = toWorld(this.model.detail.floor, x.x_m, x.y_m);
      const box = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(x.w_m + 0.04, x.h_m + 0.04, x.d_m + 0.04)),
        new THREE.LineBasicMaterial({ color: this.palette.accent }));
      box.name = "decor-sel";
      box.position.set(w.x, x.z_m + x.h_m / 2, w.z);
      box.rotation.y = rotationY(x.rotation_deg);
      this.root.add(box);
    } else {
      this.decorSel = null;
    }
    this.dirty = true;
  }

  /** test hook: client pixel of the middle of a fixture's top */
  decorScreenOf(fixtureId: string): { x: number; y: number } | null {
    const x = this.model?.detail.fixtures.find((f) => f.id === fixtureId);
    return x ? this.screenOf(x.x_m, x.y_m, x.z_m + x.h_m * 0.6) : null;
  }

  /**
   * test hook: draw a frame right now. Headless browsers run animation frames slowly (seconds apart), so a test
   * that counts draw calls renders first, to count the scene as it is rather than the last frame that happened.
   */
  renderNow(): void {
    this.syncInstances();
    this.renderer.render(this.scene, this.camera);
    this.frames++;
    this.dirty = false;
  }

  /** copy where each device and pin is now into the instanced layers (P6.14b) */
  private syncInstances(): void {
    if (!this.batch && !this.pins) return;
    this.root.updateMatrixWorld();
    this.rootInverse.copy(this.root.matrixWorld).invert();
    const lit = (id: string) => (this.pickables.get(id)?.mats[0]?.emissiveIntensity ?? 0) > 1e-4;
    this.batch?.sync(this.rootInverse, lit, (id) => this.detailNear.get(id) ?? true);
    this.pins?.sync(this.rootInverse, this.camera);
    this.declutterLabels();
  }

  /** test hook: draw calls and triangles of the last frame */
  stats(): { calls: number; triangles: number; models: number } {
    return { calls: this.renderer.info.render.calls, triangles: this.renderer.info.render.triangles, models: this.models.size };
  }

  /**
   * test hook (performance budget): add `n` made-up devices spread over the floor. Nothing is saved.
   */
  addDemoDevices(n: number): void {
    if (!this.model) return;
    const { detail, types } = this.model;
    const codes = [...types.values()].filter((t) => !t.is_container).map((t) => t.code);
    const f = detail.floor;
    const extra = Array.from({ length: n }, (_, i) => {
      const code = codes[i % codes.length] ?? "other";
      const id = `demo-${i}`;
      return {
        asset: { id, name: `demo ${i}`, type_code: code, asset_code: null, vendor: null, model: null, lifecycle: "in_use", ip_address: null },
        placement: { asset_id: id, mode: "floor", floor_id: f.id, room_id: null, room_name: null,
          x_m: 1 + ((i * 1.37) % (f.width_m - 2)), y_m: 1 + ((i * 0.61) % (f.depth_m - 2)), z_m: 0, rotation_deg: (i * 37) % 360,
          mount: "floor", container_id: null, u_start: null, u_height: null, local_x_m: null, local_y_m: null, local_z_m: null, version: 1 },
      };
    });
    this.load({ ...detail, assets: [...detail.assets, ...extra] } as FloorDetail, types);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    window.removeEventListener("keydown", this.onKey);
    this.resizeObs.disconnect();
    this.clearRoot();
    this.removeGhost();
    this.ghostMat.dispose();
    this.renderer.dispose();
    this.canvas.remove();
    this.tip.remove();
  }

  // ---------------------------------------------------------------- building

  private clearRoot(): void {
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.geometry?.userData["shared"]) m.geometry?.dispose(); // decor geometry is cached for every floor
      if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      for (const x of Array.isArray(mat) ? mat : mat ? [mat] : []) {
        if (x.userData["shared"]) continue;
        (x as THREE.MeshBasicMaterial).map?.dispose();
        x.dispose();
      }
    });
    this.decor = null;
    this.airflow = null; // its geometry and material were disposed with the root
    this.catalogMeshes.clear();
    this.root.clear();
    this.pickables.clear();
    this.labels.length = 0;
    this.named.length = 0;
    this.models.clear();
    this.rackIds.clear();
    this.parentOf.clear();
    this.markers.clear();
    this.batch = null; // its meshes were disposed with the root; geometry and materials are shared
    this.pins = null;
    this.detailNear.clear();
    this.movable.clear();
    this.surfaces.clear();
    this.halfHeights.clear();
    this.litSurface = null;
  }

  private build(animate = false): void {
    if (!this.model) return;
    const { detail, types } = this.model;
    const P = this.palette;
    const f = detail.floor;
    // remember where each model faced and stood, so a reload after a change can animate into the new pose
    const before = new Map([...this.models].map(([id, m]) => [id, { rot: m.group.rotation.y, y: m.group.position.y }]));
    this.tw.cancelAll();
    this.clearRoot();
    this.renderer.setClearColor(P.bg);
    this.scene.fog = null;
    this.hemi.color.setHex(P.sky);
    this.hemi.groundColor.setHex(P.ground);
    this.hemi.intensity = P.hemi;
    this.sun.intensity = P.sun;
    // key light from the front-left, high; the shadow camera covers the whole floor
    const span = Math.max(f.width_m, f.depth_m);
    this.sun.position.set(-span * 0.35, span * 0.9, span * 0.55);
    this.sun.target.position.set(0, 0, 0);
    const sc = this.sun.shadow.camera;
    sc.left = -span * 0.75; sc.right = span * 0.75; sc.top = span * 0.75; sc.bottom = -span * 0.75;
    sc.near = 0.5; sc.far = span * 3;
    sc.updateProjectionMatrix();

    // floor slab + faint 1 m grid
    const slab = new THREE.Mesh(new THREE.BoxGeometry(f.width_m, 0.05, f.depth_m),
      new THREE.MeshStandardMaterial({ color: P.floor, roughness: 0.92, metalness: 0, polygonOffset: true,
        polygonOffsetFactor: 2, polygonOffsetUnits: 2 }));
    slab.position.y = -0.025;
    slab.receiveShadow = true;
    this.root.add(slab);
    const pts: number[] = [];
    for (let x = 0; x <= f.width_m + 1e-6; x += 1) pts.push(x - f.width_m / 2, 0.002, -f.depth_m / 2, x - f.width_m / 2, 0.002, f.depth_m / 2);
    for (let y = 0; y <= f.depth_m + 1e-6; y += 1) pts.push(-f.width_m / 2, 0.002, y - f.depth_m / 2, f.width_m / 2, 0.002, y - f.depth_m / 2);
    const grid = new THREE.BufferGeometry();
    grid.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    this.root.add(new THREE.LineSegments(grid, new THREE.LineBasicMaterial({ color: P.grid, transparent: true, opacity: P.gridOpacity })));

    // rooms: tinted floor zones + outline + label
    for (const r of detail.rooms) {
      const shape = new THREE.Shape(r.polygon.map(([x, y]) => {
        const w = toWorld(f, x, y);
        return new THREE.Vector2(w.x, -w.z); // shape is in XY; rotated flat below
      }));
      const zone = new THREE.Mesh(new THREE.ShapeGeometry(shape),
        new THREE.MeshStandardMaterial({ color: r.color ?? "#94a3b8", roughness: 0.95, transparent: true,
          opacity: P.roomOpacity, depthWrite: false }));
      zone.rotation.x = -Math.PI / 2;
      zone.position.y = 0.004;
      zone.receiveShadow = true;
      this.root.add(zone);
      const outline = r.polygon.map(([x, y]) => { const w = toWorld(f, x, y); return new THREE.Vector3(w.x, 0.006, w.z); });
      this.root.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(outline),
        new THREE.LineBasicMaterial({ color: r.color ?? "#94a3b8" })));
      // where the 2D plan has it: placed by hand, or near the room's top edge so it doesn't collide
      // with equipment labels in the middle; drawn over furniture, and steps aside for pins (declutterLabels)
      const c = roomLabelAt(r, 0.7);
      const w = toWorld(f, c.x, c.y);
      this.addLabel(makeLabel(r.name, null, P.label, 0.16, true), w.x, 0.25, w.z, PRIORITY.room);
    }

    // fixtures
    const colorOf: Record<string, number> = { wall: P.wall, glass_wall: P.glass, window: P.glass, partition: P.partition,
      desk: P.desk, cabinet: P.cabinet, column: P.wall, door: P.door };
    const decor: DecorItem[] = [];
    for (const x of detail.fixtures) {
      const w = toWorld(f, x.x_m, x.y_m);
      const model = typeof x.props["model"] === "string" ? x.props["model"] : null;
      const tint = typeof x.props["color"] === "string" ? x.props["color"] : null;
      if (x.kind === "decor") { // drawn together, one draw call per model
        decor.push({ fixtureId: x.id, model: model ?? "", x: w.x, y: x.z_m + x.h_m / 2, z: w.z,
          rotationY: rotationY(x.rotation_deg), size: [x.w_m, x.h_m, x.d_m], color: tint });
        continue;
      }
      if (x.kind === "label") {
        const sub = typeof x.props["sub"] === "string" && x.props["sub"] ? x.props["sub"] : null; // e.g. the server room's entrance sign
        this.addLabel(makeLabel(String(x.props["text"] ?? ""), sub, P.label, sub ? 0.16 : 0.13, true), w.x, Math.max(1.8, x.z_m + x.h_m), w.z,
          PRIORITY.text);
        continue;
      }
      if (x.kind === "opening") {
        const frame = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(x.w_m, x.h_m, x.d_m)),
          new THREE.LineBasicMaterial({ color: P.accent }));
        frame.position.set(w.x, x.z_m + x.h_m / 2, w.z);
        frame.rotation.y = rotationY(x.rotation_deg);
        this.root.add(frame);
        continue;
      }
      // a desk or cabinet picked from the catalog keeps its own material so it can light up as a drop surface
      const m = model && byId(model) ? catalogMesh(model, [x.w_m, x.h_m, x.d_m], tint)
        : buildFixture(x.kind, [x.w_m, x.h_m, x.d_m], colorOf[x.kind] ?? P.partition);
      if (!m) continue;
      const mat = m.material as THREE.MeshStandardMaterial;
      mat.roughness = x.kind === "desk" ? 0.62 : 0.85;
      mat.metalness = 0.04;
      const opacity = SEE_THROUGH[x.kind] ?? 1;
      if (opacity < 1) {
        mat.transparent = true;
        mat.opacity = opacity;
        mat.depthWrite = false;
        m.renderOrder = 2;
        m.castShadow = false;
      }
      m.position.set(w.x, x.z_m + x.h_m / 2, w.z);
      m.rotation.y = rotationY(x.rotation_deg);
      this.root.add(m);
      if (SURFACE_KINDS.has(x.kind)) this.surfaces.set(x.id, m);
      if (model && byId(model)) this.catalogMeshes.set(m, x.id);
    }
    if (decor.length) {
      this.decor = buildDecorLayer(decor);
      this.decor.setVisible(this.decorVisible);
      this.root.add(this.decor.group);
    }
    for (const m of this.catalogMeshes.keys()) m.visible = this.decorVisible;
    this.removeGhost(); // what it previewed is on the floor now
    if (this.decorSel) this.selectDecor(this.decorSel);

    // equipment
    const racks = new Map(Object.entries(detail.racks ?? {}));
    const tf = assetTransforms(f, detail.assets, types, racks);
    const groups = new Map<string, THREE.Object3D>();
    const ordered = [...tf.entries()].sort((a, b) => Number(a[1].parent !== null) - Number(b[1].parent !== null));
    for (const [id, t] of ordered) {
      const pa = detail.assets.find((x) => x.asset.id === id);
      if (!pa) continue;
      const type = types.get(pa.asset.type_code);
      const parent = t.parent ? groups.get(t.parent) : this.root;
      if (!parent) continue;
      if (t.parent) this.parentOf.set(id, t.parent);
      const isRack = racks.has(id);
      if (isRack) this.rackIds.add(id);
      const obj = this.device(id, t, modelFor(pa.asset, pa.placement.mode).code, type,
        isRack ? makeRackLabel(pa.asset.name, detail.rack_labels?.[id], this.palette.label, type?.color ?? "#94a3b8") : null);
      parent.add(obj);
      groups.set(id, obj);
      // inside a rack the top cover would shade everything; keep the contents lit so they read through the glass
      if (t.parent) { const m = this.models.get(id); if (m) m.body.receiveShadow = false; }
      if (!t.parent) {
        this.movable.set(id, obj);
        this.halfHeights.set(id, t.size[1] / 2);
      }
      if (!t.parent && !isRack) {
        // racks already carry a name label; everything else gets a screen-sized pin so small gear (APs, cameras…) is findable on a 20+ m floor
        const pin = pinSprite(typeIcon(pa.asset.type_code), type?.color ?? "#94a3b8");
        pin.position.set(t.position.x, t.position.y + t.size[1] / 2 + 0.35, t.position.z);
        pin.userData["assetId"] = id;
        this.markers.set(id, pin);
        this.labels.push(pin);
        this.root.add(pin);
      }
    }
    const placed = (id: string): Placed | null => {
      const t = tf.get(id);
      return t && !t.parent ? { x: t.position.x, y: t.position.y, z: t.position.z, size: t.size, rotationY: t.rotationY } : null;
    };
    const air = airSetup(
      detail.assets.filter((a) => a.asset.type_code === "aircon").map((a) => placed(a.asset.id)).filter((x): x is Placed => x !== null),
      [...racks.keys()].map(placed).filter((x): x is Placed => x !== null));
    if (air) {
      this.airflow = createAirflow(air.sources, air.target);
      this.airflow.points.visible = this.effects;
      this.airCentre.set(new THREE.Vector3(air.target.x, air.target.y, air.target.z), 3.5);
      this.root.add(this.airflow.points);
    }
    this.batch = new DeviceBatch([...this.models].map(([id, model]) => ({ id, model })));
    this.batch.setTint(this.heat);
    this.root.add(this.batch.group);
    this.pins = new PinLayer([...this.markers.values()], "#a3b0c2", () => { this.dirty = true; });
    this.root.add(this.pins.mesh);
    this.setLabels(this.showLabels);
    if (!this.shadows) this.setShadows(false);
    if (animate) this.animateIn(before);
    this.dirty = true;
  }

  /** After a reload: a turned item swings to its new angle; a just-dropped item settles onto its spot. */
  private animateIn(before: Map<string, { rot: number; y: number }>): void {
    const now = performance.now();
    const drop = this.settling && this.settling.until > now ? this.settling.id : null;
    this.settling = null;
    for (const [id, m] of this.models) {
      const was = before.get(id);
      if (!was) continue;
      const g = m.group;
      const rot = g.rotation.y;
      if (Math.abs(rot - was.rot) > 1e-3) {
        const end = shortestAngle(was.rot, rot);
        g.rotation.y = was.rot;
        this.tw.to(`rot:${id}`, [was.rot], [end], DUR.move, ([r]) => { g.rotation.y = r ?? end; }, easeInOut,
          () => { g.rotation.y = rot; });
      }
      if (id === drop) {
        const y = g.position.y;
        g.position.y = y + LIFT;
        this.tw.to(`settle:${id}`, [y + LIFT], [y], DUR.move, ([v]) => { g.position.y = v ?? y; }, easeOut);
      }
    }
  }

  private addLabel(s: THREE.Sprite, x: number, y: number, z: number, priority: number): void {
    s.position.set(x, y, z);
    this.labels.push(s);
    this.named.push({ sprite: s, priority });
    s.material.depthTest = false; // over desks and racks: overlaps are settled by declutterLabels instead
    this.root.add(s);
  }

  /**
   * Fade out the name labels that would cover a device pin or a more important label on screen, and back in when
   * there is room again (declutter.ts). Runs with every drawn frame, so it follows the camera.
   */
  private declutterLabels(): void {
    if (!this.named.length) return;
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1;
    const e = this.camera.projectionMatrix.elements, p0 = e[0] ?? 1, p5 = e[5] ?? 1;
    const boxes: Box[] = (this.pins?.screenRects(this.camera, w, h) ?? []).map((rect) => ({ rect, priority: 0, fixed: true }));
    const pins = boxes.length;
    const v = new THREE.Vector3();
    const inView = this.named.map(({ sprite, priority }) => {
      let shown = sprite.visible;
      for (let o = sprite.parent; o && shown; o = o.parent) shown = o.visible;
      if (!shown) return false;
      sprite.getWorldPosition(v).project(this.camera);
      if (v.z > 1 || v.z < -1) return false;
      const hx = 0.5 * sprite.scale.x * p0, hy = 0.5 * sprite.scale.y * p5; // screen-sized sprites (sizeAttenuation off)
      boxes.push({ rect: [((v.x - hx + 1) / 2) * w, ((1 - v.y - hy) / 2) * h, ((v.x + hx + 1) / 2) * w, ((1 - v.y + hy) / 2) * h], priority });
      return true;
    });
    const show = declutter(boxes);
    let k = pins;
    this.named.forEach(({ sprite }, i) => {
      const target = inView[i] ? (show[k++] ? 1 : 0) : 1;
      const m = sprite.material;
      const next = this.reduceMotion ? target : m.opacity + (target - m.opacity) * 0.3;
      m.opacity = Math.abs(next - target) < 0.02 ? target : next;
      if (m.opacity !== target) this.dirty = true; // keep drawing until the fade ends
    });
  }

  private device(id: string, t: Transform, code: string, type: AssetType | undefined, rackLabel: THREE.Sprite | null): THREE.Object3D {
    const m = sharedModel(code, t.size, type?.color ?? "#94a3b8"); // copies share geometry: drawn instanced
    m.group.position.set(t.position.x, t.position.y, t.position.z);
    m.group.rotation.y = t.rotationY;
    for (const part of [m.body, m.detail, m.glass, m.led]) if (part) part.userData["assetId"] = id;
    this.models.set(id, m);
    for (const part of [m.body, m.led]) shine(part?.material, this.env, this.envIntensity);
    this.pickables.set(id, { id, mesh: m.pick, mats: [m.body.material as THREE.MeshStandardMaterial], baseScale: 1 });
    if (rackLabel) {
      const label = rackLabel;
      label.position.set(0, t.size[1] / 2 + 0.35, 0);
      this.labels.push(label);
      this.named.push({ sprite: label, priority: PRIORITY.rack });
      label.material.depthTest = false;
      m.group.add(label);
    }
    return m.group;
  }

  /** Highlight the hovered / selected item. Changes fade; `instant` for a freshly built floor. */
  private paint(instant = false): void {
    const accent = this.palette.accent;
    const ms = instant ? 0 : DUR.quick;
    for (const p of this.pickables.values()) {
      const on = p.id === this.selected;
      const hov = p.id === this.hovered;
      const mk = this.marked.has(p.id);
      const glow = on ? 0.2 : hov ? 0.1 : mk ? 0.12 : 0; // a tint, so ports and panels stay readable
      const g = this.rackIds.has(p.id) ? undefined : this.models.get(p.id)?.group;
      const scale = on ? 1.06 : hov || mk ? 1.03 : 1;
      const glowNow = p.mats[0]?.emissiveIntensity ?? 0;
      const scaleNow = g?.scale.x ?? 1;
      for (const m of p.mats) m.emissive.setHex(accent);
      if (Math.abs(glowNow - glow) < 1e-4 && Math.abs(scaleNow - scale) < 1e-4) continue;
      this.tw.to(`hl:${p.id}`, [glowNow, scaleNow], [glow, scale], ms, ([i, k]) => {
        for (const m of p.mats) m.emissiveIntensity = i ?? glow;
        g?.scale.setScalar(k ?? scale);
      });
    }
    for (const [id, m] of this.markers) {
      const to = id === this.selected ? 0.06 : id === this.hovered || this.marked.has(id) ? 0.052 : 0.045;
      if (Math.abs(m.scale.x - to) > 1e-4) this.tw.to(`pin:${id}`, [m.scale.x], [to], ms, ([v]) => m.scale.setScalar(v ?? to));
    }
    this.dirty = true;
  }

  /** hide small detail on far-away models (every few frames; cheap) */
  private lod(): void {
    if (++this.frame % 6) return;
    const at = new THREE.Vector3();
    for (const [id, m] of this.models) {
      m.group.getWorldPosition(at);
      this.detailNear.set(id, at.distanceTo(this.camera.position) < LOD_M);
    }
  }

  // ---------------------------------------------------------------- camera + input

  private goto(v: { th: number; ph: number; r: number; t: THREE.Vector3 }, instant = false): void {
    this.g.th = v.th; this.g.ph = v.ph; this.g.r = v.r; this.g.t.copy(v.t);
    this.clamp();
    if (instant) { this.v.th = this.g.th; this.v.ph = this.g.ph; this.v.r = this.g.r; this.v.t.copy(this.g.t); }
  }

  private clamp(): void {
    this.setGoal(clampOrbit(this.cameraState(), this.model?.detail.floor ?? { width_m: 30, depth_m: 30 }));
  }

  private setGoal(o: Orbit): void {
    this.g.th = o.th; this.g.ph = o.ph; this.g.r = o.r; this.g.t.set(o.t.x, o.t.y, o.t.z);
  }

  /** move the goal parallel to the floor, as if the floor were dragged by (dx, dy) pixels */
  private pan(dx: number, dy: number): void {
    const t = panBy(this.cameraState(), dx, dy, this.host.clientHeight || 600, THREE.MathUtils.degToRad(this.camera.fov));
    this.g.t.set(t.x, t.y, t.z);
    this.clamp();
  }

  /** zoom by `factor` (<1 = closer) toward the floor point under a screen position */
  private zoomAt(clientX: number, clientY: number, factor: number): void {
    const hit = this.planeHit(clientX, clientY);
    const near = hit && this.model ? this.insideFloor(hit) : null;
    this.setGoal(zoomToward(this.cameraState(), near, factor));
    this.clamp();
  }

  private insideFloor(p: Vec3): Vec3 | null {
    if (!this.model) return null;
    const f = this.model.detail.floor;
    // aiming at the sky far beyond the floor would fling the camera away; only zoom toward points near the floor
    return Math.abs(p.x) <= f.width_m / 2 + 3 && Math.abs(p.z) <= f.depth_m / 2 + 3 ? p : null;
  }

  /** fly to the asset or floor point under the cursor */
  private focusAt(e: MouseEvent): void {
    const id = this.hit(e);
    const p = id ? this.pickables.get(id) : undefined;
    if (p) {
      const pos = new THREE.Vector3();
      p.mesh.getWorldPosition(pos);
      this.goto({ th: this.g.th, ph: Math.min(this.g.ph, 1.05), r: 3.2, t: pos });
      return;
    }
    const hit = this.planeHit(e.clientX, e.clientY);
    const at = hit ? this.insideFloor(hit) : null;
    if (at) this.goto({ th: this.g.th, ph: this.g.ph, r: Math.max(4, Math.min(this.g.r * 0.6, 10)), t: new THREE.Vector3(at.x, 0, at.z) });
  }

  private key(e: KeyboardEvent): void {
    if (e.defaultPrevented || isTyping(e.target) || !this.visible()) return;
    if (document.querySelector("dialog[open]")) return;
    const a = keyAction(e);
    if (!a) return;
    e.preventDefault();
    this.handlers.onUserInput?.();
    const step = Math.max(40, (this.host.clientHeight || 600) * 0.08); // in screen pixels, so it scales with zoom
    if ("pan" in a) this.pan(-a.pan[0] * step, -a.pan[1] * step);
    else if ("rotate" in a) this.g.th += a.rotate * 0.15;
    else if ("zoom" in a) this.g.r *= 1 + 0.12 * a.zoom;
    else this.view("all");
    this.clamp();
  }

  private visible(): boolean {
    return this.canvas.isConnected && this.host.offsetParent !== null && getComputedStyle(this.host).visibility !== "hidden";
  }

  private readonly loop = (time: number): void => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (time - this.last) / 1000 || 0.016);
    this.last = time;
    const k = this.reduceMotion ? 1 : 1 - Math.exp(-dt * 12);
    this.v.th += (this.g.th - this.v.th) * k;
    this.v.ph += (this.g.ph - this.v.ph) * k;
    this.v.r += (this.g.r - this.v.r) * k;
    this.v.t.lerp(this.g.t, k);
    const moving = this.tw.step(time);
    if (this.effects && this.airflow && document.visibilityState === "visible") {
      // drawn continuously only while the room is on screen
      this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse));
      if (this.frustum.intersectsSphere(this.airCentre)) { this.airflow.step(dt); this.dirty = true; }
    }
    if (settled(this.v, this.g)) { this.v.th = this.g.th; this.v.ph = this.g.ph; this.v.r = this.g.r; this.v.t.copy(this.g.t); }
    // the camera always follows its pose (picking and test hooks read it); only the draw is skipped when idle
    const s = Math.sin(this.v.ph);
    const pos = this.camera.position;
    const before = pos.clone();
    pos.set(this.v.t.x + this.v.r * s * Math.sin(this.v.th), this.v.t.y + this.v.r * Math.cos(this.v.ph),
      this.v.t.z + this.v.r * s * Math.cos(this.v.th));
    this.camera.lookAt(this.v.t);
    this.camera.updateMatrixWorld();
    const camMoved = before.distanceToSquared(pos) > 1e-10 || !this.lookAt.equals(this.v.t);
    this.lookAt.copy(this.v.t);
    if (!this.dirty && !moving && !camMoved && !this.drag) return; // nothing changed: don't redraw
    this.dirty = false;
    this.frames++;
    this.lod();
    this.syncInstances();
    this.renderer.render(this.scene, this.camera);
  };

  private resize(): void {
    const w = this.host.clientWidth || 1;
    const hgt = this.host.clientHeight || 1;
    this.renderer.setSize(w, hgt, false);
    this.camera.aspect = w / hgt;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  private planeHit(clientX: number, clientY: number): THREE.Vector3 | null {
    const r = this.canvas.getBoundingClientRect();
    this.pointer.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.pointer, this.camera);
    const out = new THREE.Vector3();
    return this.ray.ray.intersectPlane(this.floorPlane, out);
  }

  private hit(e: PointerEvent | MouseEvent): string | null {
    const r = this.canvas.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.pointer, this.camera);
    // a pile's count badge zooms in instead (stackAt); pins hidden in a pile are not there to click
    const visibleMarkers = this.showLabels ? [...this.markers.values()].filter((m) => !m.userData["stack"] && !m.userData["stacked"]) : [];
    const meshes: THREE.Object3D[] = [...visibleMarkers, ...[...this.pickables.values()].map((p) => p.mesh)];
    let first: string | null = null;
    for (const h of this.ray.intersectObjects(meshes, false)) {
      const id = h.object.userData["assetId"] as string | undefined;
      if (!id) continue;
      if (first === null) {
        first = id;
        if (!this.rackIds.has(id)) return id;
      } else if (this.parentOf.get(id) === first) {
        return id; // seen through the rack's glass: the device inside wins
      }
    }
    return first;
  }

  /** the world point of the pile (count badge) under the pointer, if the nearest thing there is one */
  private stackAt(e: PointerEvent | MouseEvent): THREE.Vector3 | null {
    if (!this.showLabels) return null;
    const r = this.canvas.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.pointer, this.camera);
    const heads = [...this.markers.values()].filter((m) => m.userData["stack"]);
    const h = heads.length ? this.ray.intersectObjects(heads, false)[0] : undefined;
    return (h?.object.userData["stack"] as { at: THREE.Vector3 } | undefined)?.at ?? null;
  }

  /** zoom in on a pile until its pins have room to spread (a third of the distance, centred on it) */
  private openStack(at: THREE.Vector3): void {
    this.goto({ th: this.g.th, ph: this.g.ph, r: this.g.r * 0.4, t: new THREE.Vector3(at.x, 0, at.z) });
    this.dirty = true;
  }

  /** the decor item (or catalog desk/cabinet) under the pointer */
  private decorHit(e: PointerEvent | MouseEvent): string | null {
    if (!this.decorVisible) return null;
    const r = this.canvas.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.pointer, this.camera);
    const targets = [...(this.decor?.group.children ?? []), ...this.catalogMeshes.keys()];
    for (const h of this.ray.intersectObjects(targets, false)) {
      const id = this.catalogMeshes.get(h.object) ?? this.decor?.ownerOf(h.object, h.instanceId) ?? null;
      if (id) return id;
    }
    return null;
  }

  private dragTo(clientX: number, clientY: number): void {
    if (!this.drag || !this.model) return;
    const at = this.planeHit(clientX, clientY);
    if (!at) return;
    const f = this.model.detail.floor;
    const p = fromWorld(f, at.x + this.drag.off.x, at.z + this.drag.off.z);
    const q = clampToFloor(f, snap(p.x), snap(p.y));
    const w = toWorld(f, q.x, q.y);
    const { obj, id, half, mount, onDesks } = this.drag;
    const surface = onDesks ? surfaceAt(this.model.detail.fixtures, q.x, q.y) : null;
    const m = mountOnDrop(mount, surface);
    const rest = m ? m.z_m + half : obj.position.y - this.lift; // ceiling/wall gear keeps its height
    if (!this.tw.has("lift") && this.lift === 0) {
      this.tw.to("lift", [0], [LIFT], DUR.quick, ([v]) => { this.lift = v ?? LIFT; }, easeOut); // picked up
    }
    const y = rest + this.lift;
    const dx = w.x - obj.position.x, dy = y - obj.position.y, dz = w.z - obj.position.z;
    obj.position.set(w.x, y, w.z);
    const pin = this.markers.get(id);
    if (pin) { pin.position.x += dx; pin.position.y += dy; pin.position.z += dz; }
    this.lightSurface(m?.mount === "desk" ? surface?.fixtureId ?? null : null);
    this.canvas.style.cursor = "grabbing";
    this.dirty = true;
  }

  private cancelDrag(): void {
    if (this.decorDrag) { this.decorDrag = null; this.removeGhost(); }
    if (!this.drag) return;
    const { obj, start, id } = this.drag;
    const pin = this.markers.get(id);
    if (pin) pin.position.add(start.clone().sub(obj.position));
    obj.position.copy(start);
    this.drag = null;
    this.tw.cancel("lift");
    this.lift = 0;
    this.lightSurface(null);
    this.dirty = true;
  }

  /** glow on the desk/cabinet top an item would be put on */
  private lightSurface(id: string | null): void {
    if (id === this.litSurface) return;
    const set = (fid: string | null, on: boolean) => {
      const mat = fid ? this.surfaces.get(fid)?.material : undefined;
      if (mat instanceof THREE.MeshStandardMaterial) {
        mat.emissive.setHex(on ? this.palette.accent : 0x000000);
        mat.emissiveIntensity = on ? 0.55 : 0;
      }
    };
    set(this.litSurface, false);
    set(id, true);
    this.litSurface = id;
    this.dirty = true;
  }

  /** test hook: client pixel position of a plan point (metres) at height z, using the camera's current pose */
  screenOf(x: number, y: number, z = 0): { x: number; y: number } | null {
    if (!this.model) return null;
    const w = toWorld(this.model.detail.floor, x, y);
    const v = new THREE.Vector3(w.x, z, w.z).project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
  }

  /** test hook: the desk currently lit as a drop target */
  litDropSurface(): string | null {
    return this.litSurface;
  }

  private showTip(id: string | null, e?: PointerEvent): void {
    const pa = id && this.model ? this.model.detail.assets.find((x) => x.asset.id === id) : undefined;
    if (!pa || !e) { this.tip.style.display = "none"; return; }
    const t = this.model?.types.get(pa.asset.type_code);
    this.tipAt(`${pa.asset.name} · ${t?.name_th ?? pa.asset.type_code}`, e);
  }

  private tipAt(text: string, e: PointerEvent): void {
    this.tip.textContent = text;
    const r = this.host.getBoundingClientRect();
    this.tip.style.display = "block";
    this.tip.style.left = Math.min(e.clientX - r.left + 14, r.width - 260) + "px";
    this.tip.style.top = e.clientY - r.top + 14 + "px";
  }

  private bindInput(): void {
    const c = this.canvas;
    const mid = () => {
      const [a, b] = [...this.pointers.values()] as [[number, number], [number, number]];
      return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, d: Math.hypot(a[0] - b[0], a[1] - b[1]) };
    };
    let lastMid = { x: 0, y: 0 };
    c.addEventListener("contextmenu", (e) => e.preventDefault()); // right-drag pans
    c.addEventListener("mousedown", (e) => { if (e.button === 1) e.preventDefault(); }); // no autoscroll on middle-drag
    c.addEventListener("pointerdown", (e) => {
      this.handlers.onUserInput?.();
      c.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, [e.clientX, e.clientY]);
      this.moved = 0;
      if (this.pointers.size === 2) {
        const m = mid();
        this.pinch = m.d;
        lastMid = m;
        this.cancelDrag();
        return;
      }
      const panButton = e.button === 1 || e.button === 2 || (e.button === 0 && e.shiftKey);
      this.gesture = panButton ? "pan" : "rotate";
      if (panButton) {
        c.style.cursor = "grabbing";
      } else if (this.editMode) {
        const id = this.hit(e);
        const obj = id ? this.movable.get(id) : undefined;
        const at = this.planeHit(e.clientX, e.clientY);
        if (id && obj && at) {
          const pa = this.model?.detail.assets.find((x) => x.asset.id === id);
          const container = Boolean(pa && this.model?.types.get(pa.asset.type_code)?.is_container);
          this.drag = { id, obj, off: new THREE.Vector3(obj.position.x - at.x, 0, obj.position.z - at.z),
                        start: obj.position.clone(), half: this.halfHeights.get(id) ?? 0,
                        mount: pa?.placement.mount ?? null, onDesks: !container && !(pa && modelFor(pa.asset, "floor").code === "mfp") };
        } else if (!id && this.handlers.onMoveDecor) {
          // a placed decor item: the caller shows a ghost where it would go (the item itself is instanced)
          const fid = this.decorHit(e);
          const f = fid ? this.model?.detail.fixtures.find((x) => x.id === fid) : undefined;
          const p = this.floorPointAt(e.clientX, e.clientY);
          if (f && p && typeof f.props["model"] === "string" && byId(f.props["model"])) {
            this.decorDrag = { id: f.id, dx: f.x_m - p.x, dy: f.y_m - p.y };
          }
        }
      }
    });
    c.addEventListener("pointermove", (e) => {
      const prev = this.pointers.get(e.pointerId);
      if (prev) {
        const dx = e.clientX - prev[0], dy = e.clientY - prev[1];
        this.pointers.set(e.pointerId, [e.clientX, e.clientY]);
        this.moved += Math.abs(dx) + Math.abs(dy);
        if (this.drag && this.pointers.size === 1) {
          if (this.moved >= 6) this.dragTo(e.clientX, e.clientY);
          return;
        }
        const dd = this.decorDrag;
        if (dd && this.pointers.size === 1) {
          const p = this.moved >= 6 ? this.floorPointAt(e.clientX, e.clientY) : null;
          if (p) { this.handlers.onMoveDecor?.(dd.id, p.x + dd.dx, p.y + dd.dy, false); c.style.cursor = "grabbing"; }
          return;
        }
        if (this.pointers.size === 1) {
          if (this.gesture === "pan") this.pan(dx, dy);
          else { this.g.th -= dx * 0.006; this.g.ph -= dy * 0.006; }
        } else if (this.pointers.size === 2) {
          // two fingers: move together = pan, spread/pinch = zoom toward the fingers
          const m = mid();
          this.pan(m.x - lastMid.x, m.y - lastMid.y);
          if (this.pinch > 0 && m.d > 0) this.zoomAt(m.x, m.y, this.pinch / m.d);
          this.pinch = m.d;
          lastMid = m;
        }
        this.clamp();
        return;
      }
      if (e.pointerType !== "mouse") return;
      const id = this.hit(e);
      if (id !== this.hovered) {
        this.hovered = id;
        this.paint();
        c.style.cursor = id ? (this.editMode && this.movable.has(id) ? "move" : "pointer") : "";
      }
      if (!id) c.style.cursor = this.stackAt(e) ? "zoom-in" : "";
      if (id) { this.showTip(id, e); return; }
      // decor: its catalog name on hover
      const fid = this.decorHit(e);
      const x = fid ? this.model?.detail.fixtures.find((f) => f.id === fid) : undefined;
      const entry = typeof x?.props["model"] === "string" ? byId(x.props["model"]) : undefined;
      if (entry) {
        this.tipAt(entry.th, e);
        c.style.cursor = this.editMode && this.handlers.onMoveDecor ? "move" : this.editMode && this.handlers.onPickDecor ? "pointer" : "";
      } else {
        this.showTip(null);
      }
    });
    c.addEventListener("pointerup", (e) => {
      const was = this.pointers.size;
      this.pointers.delete(e.pointerId);
      if (this.pointers.size === 1) {
        // one finger lifted from a two-finger gesture: carry on without jumping
        this.gesture = "rotate";
        this.moved = 99;
      }
      const dd = this.decorDrag;
      this.decorDrag = null;
      if (dd && this.moved >= 6) {
        c.style.cursor = "";
        const p = this.floorPointAt(e.clientX, e.clientY);
        if (p) this.handlers.onMoveDecor?.(dd.id, p.x + dd.dx, p.y + dd.dy, true);
        else this.removeGhost();
        return;
      }
      const d = this.drag;
      this.drag = null;
      this.lightSurface(null);
      if (this.gesture === "pan") c.style.cursor = "";
      if (d && this.moved >= 6 && this.model) {
        c.style.cursor = "";
        // set it down: ease to the floor now, and settle again if the reload lands mid-way
        const lifted = this.lift;
        this.tw.cancel("lift");
        this.lift = 0;
        const obj = d.obj, pin = this.markers.get(d.id);
        const base = obj.position.y - lifted;
        const pinOff = pin ? pin.position.y - obj.position.y : 0;
        this.tw.to(`settle:${d.id}`, [lifted], [0], DUR.move, ([v]) => {
          obj.position.y = base + (v ?? 0);
          if (pin) pin.position.y = obj.position.y + pinOff;
        }, easeOut);
        this.settling = { id: d.id, until: performance.now() + 2000 };
        const f = this.model.detail.floor;
        const p = fromWorld(f, d.obj.position.x, d.obj.position.z);
        const q = clampToFloor(f, snap(p.x), snap(p.y));
        this.handlers.onMove?.(d.id, q.x, q.y); // the caller saves and reloads (or reloads to undo)
        return;
      }
      if (was === 1 && this.moved < 6 && e.button === 0) {
        const pile = this.stackAt(e);
        if (pile) { this.openStack(pile); return; }
        const id = this.hit(e);
        if (this.editMode && this.handlers.onPickDecor) this.handlers.onPickDecor(id ? null : this.decorHit(e));
        this.handlers.onPick(id);
      }
    });
    c.addEventListener("pointercancel", (e) => { this.pointers.delete(e.pointerId); this.cancelDrag(); });
    c.addEventListener("dblclick", (e) => this.focusAt(e));
    // palette chips dropped onto the floor
    this.host.addEventListener("dragover", (e) => {
      if (!this.editMode || !this.model) return;
      e.preventDefault();
      if (e.dataTransfer?.types.includes(DECOR_MIME)) return; // decor never stands on a desk: the caller shows a ghost
      const p = this.floorPointAt(e.clientX, e.clientY);
      this.lightSurface(p ? surfaceAt(this.model.detail.fixtures, p.x, p.y)?.fixtureId ?? null : null);
    });
    this.host.addEventListener("dragleave", () => this.lightSurface(null));
    this.host.addEventListener("drop", (e) => {
      if (!this.editMode) return;
      e.preventDefault();
      this.lightSurface(null);
      const type = e.dataTransfer?.getData("application/x-itops-type");
      const p = this.floorPointAt(e.clientX, e.clientY);
      if (type && p) this.handlers.onDropType?.(type, p.x, p.y);
    });
    c.addEventListener("pointerleave", () => {
      if (this.hovered) { this.hovered = null; this.paint(); }
      this.showTip(null);
    });
    c.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.handlers.onUserInput?.();
      const now = performance.now();
      const intent = this.wheelLatch && now - this.wheelLatch.at < 220
        ? this.wheelLatch.intent
        : wheelIntent({ deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode, ctrlKey: e.ctrlKey,
            wheelDeltaY: (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY ?? 0 });
      this.wheelLatch = { intent, at: now };
      if (intent === "pan") {
        this.pan(-e.deltaX, -e.deltaY);
        return;
      }
      const unit = e.ctrlKey ? 0.01 : e.deltaMode === 1 ? 0.05 : e.deltaMode === 2 ? 0.5 : 0.002;
      let k = e.deltaY * unit;
      if (!e.ctrlKey) k = Math.sign(k) * Math.min(0.25, Math.max(0.06, Math.abs(k))); // every wheel tick counts
      this.zoomAt(e.clientX, e.clientY, Math.exp(Math.max(-0.5, Math.min(0.5, k))));
    }, { passive: false });
    c.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      this.handlers.onPick(null);
      e.preventDefault();
    });
    window.addEventListener("keydown", this.onKey);
  }
}

/** a catalog desk/cabinet: shared geometry, its own material (it lights up when something is dropped on it) */
function catalogMesh(model: string, size: [number, number, number], color: string | null): THREE.Mesh {
  const mat = DECOR_MATERIAL.clone();
  mat.userData = {};
  const m = new THREE.Mesh(decorGeometry(model, size, color), mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
