/**
 * IT devices in the arrange mode, the same way as decor (P6.15): the "อุปกรณ์" panel (waiting devices and new
 * ones by type), a ghost that follows a dragged card over the 3D or 2D plan (red and refused in a wall, desks
 * light up), and the keys for the selected device — R turns, Delete takes it off the plan (the register keeps
 * it), Ctrl+D adds another of the same kind beside it, Ctrl+Z undoes. Every change goes on the plan history.
 */
import { assetsApi, type AssetRow } from "../api/assets";
import { errText } from "../api/client";
import { floorsApi } from "../api/floors";
import type { AssetType, FloorDetail, Placement } from "../api/types";
import { nearestClear } from "../lib/decor-place";
import { ASSET_MIME, CEILING_TYPES, TYPE_MIME, copyBody, wallBlocks } from "../lib/device-place";
import { modelFor, newBody } from "../lib/device-model";
import { h } from "../lib/dom";
import { snap } from "../lib/edit";
import { mountOnDrop, surfaceAt } from "../lib/surface";
import type { History } from "../plan2d/history";
import type { PlanView } from "../plan2d/plan-view";
import { deviceThumb } from "../scene/decor/thumbs";
import type { FloorScene } from "../scene/floor-scene";
import { DeviceCommands } from "./device-commands";
import { type DeviceDrag, createDevicePanel } from "./device-panel";
import { icon } from "./kit";
import { type FloatingPanel, floatingPanel } from "./kit/floating-panel";

export interface DeviceToolsDeps {
  stage: HTMLElement;
  tray: HTMLElement;
  sceneHost: HTMLElement;
  planHost: HTMLElement;
  scene: () => FloorScene | null;
  plan: () => PlanView | null;
  detail: () => FloorDetail | null;
  types: Map<string, AssetType>;
  history: History;
  editing: () => boolean;
  selected: () => string | null;
  select: (id: string | null) => void;
  say: (msg: string) => void;
  reload: () => Promise<void>;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  canAdd: boolean;
}

const WALL_MSG = "วางทับผนังไม่ได้ — เลื่อนออกจากผนังก่อน";
const COPY_OFFSET = 0.5;

export function createDeviceTools(deps: DeviceToolsDeps) {
  const cmd = new DeviceCommands(floorsApi, deps.history);
  let dragging: DeviceDrag | null = null;
  let open = false;
  let byUser = false; // opened with its button (kept when switching 3D ↔ 2D), not by the arrange mode itself

  const panel = createDevicePanel({
    types: () => [...deps.types.values()],
    level: () => deps.detail()?.floor.level ?? null,
    canAdd: deps.canAdd,
    canPlace: true,
    listWaiting: async (q) => (await assetsApi.list(new URLSearchParams({ placed: "false", q, page_size: "200", sort: "name" }).toString())).items,
    thumb: deviceThumb,
    onPlace: (r) => later(() => placeNearMiddle(r)),
    onAdd: (t, name) => later(() => addNearMiddle(t, name)),
    onDrag: (d) => {
      dragging = d;
      if (!d) { deps.scene()?.setGhost(null); deps.plan()?.setGhost(null); }
    },
  });
  const button = h("button", { type: "button", class: "k-btn", id: "device-btn", "data-size": "sm", "aria-pressed": "false", "aria-label": "อุปกรณ์",
    "aria-controls": "device-panel", title: "อุปกรณ์: วางอุปกรณ์ที่ยังไม่ได้วาง หรือเพิ่มใหม่" }, icon("monitor"), h("span", { class: "lbl" }, "อุปกรณ์"));
  button.addEventListener("click", () => { byUser = !open; setOpen(!open); });
  panel.closeButton.addEventListener("click", () => setOpen(false));
  const fp: FloatingPanel = floatingPanel({ id: "devices", el: panel.el, label: "อุปกรณ์", icon: "monitor", handle: ".dh",
    container: deps.stage, tray: deps.tray, isOpen: () => open, min: { w: 280, h: 220 }, max: { w: 720, h: 2000 } });
  panel.closeButton.before(fp.minButton);

  /** `user`: whether this is the user's own choice (it then follows them between 3D and 2D) */
  function setOpen(on: boolean, user?: boolean): void {
    if (user !== undefined) byUser = user;
    open = on;
    panel.el.hidden = !on;
    button.setAttribute("aria-pressed", String(on));
    if (on) { fp.restore(); fp.front(); void panel.refresh(); }
  }

  // ---- where things go

  /** mount and height for a device put down at (x, y): ceiling gear goes up, the rest stands on a desk if there is one */
  function mountFor(t: AssetType | undefined, x: number, y: number, look?: string): { mount: string; z_m: number } {
    const fh = deps.detail()?.floor.height_m ?? 2.7;
    if (look === "mfp") return { mount: "floor", z_m: 0 }; // a copier stands on the floor, never on a desk
    if (t && CEILING_TYPES.has(t.code)) return { mount: "ceiling", z_m: Math.round((fh - t.default_h_m - 0.08) * 100) / 100 };
    return mountOnDrop("floor", t?.is_container ? null : surfaceAt(deps.detail()?.fixtures ?? [], x, y)) ?? { mount: "floor", z_m: 0 };
  }

  const blocked = (t: AssetType | undefined, x: number, y: number) =>
    Boolean(t && wallBlocks(t, x, y, deps.detail()?.fixtures ?? []));

  function floorBody(t: AssetType | undefined, x: number, y: number, rotation = 0, look?: string): Record<string, unknown> {
    return { mode: "floor", floor_id: deps.detail()?.floor.id, x_m: x, y_m: y, rotation_deg: rotation, ...mountFor(t, x, y, look) };
  }

  async function run<T>(fn: () => Promise<T>, done: string): Promise<T | null> {
    try {
      const out = await fn();
      deps.say(done);
      return out;
    } catch (e) {
      deps.say(errText(e));
      return null;
    } finally {
      await deps.reload(); // on failure this puts things back where the server says they are
      if (open) void panel.refresh();
    }
  }

  /** A new device of type `code` at (x, y); `name` picks a second look (the copier card). */
  async function addAt(code: string, x: number, y: number, name?: string): Promise<boolean> {
    const t = deps.types.get(code);
    if (!deps.detail() || !t) return false;
    if (blocked(t, x, y)) { deps.say(WALL_MSG); return false; }
    const newName = name ?? `${t.name_th} ใหม่`;
    const body = newBody(code, newName);
    const look = modelFor(body, "floor").code;
    const made = await run(() => cmd.create(body, floorBody(t, x, y, 0, look), `เพิ่ม${newName}`),
      "เพิ่มอุปกรณ์แล้ว — กรอกรายละเอียดในแท็บทรัพย์สิน");
    if (made) deps.select(made.id);
    return made !== null;
  }

  /** A device from the register that is not on the plan yet, put down at (x, y). */
  async function placeAt(r: Pick<AssetRow, "id" | "name" | "type_code">, x: number, y: number): Promise<boolean> {
    const t = deps.types.get(r.type_code);
    if (!deps.detail()) return false;
    if (blocked(t, x, y)) { deps.say(WALL_MSG); return false; }
    const ok = await run(async () => cmd.place(r.id, await floorsApi.placement(r.id), floorBody(t, x, y, 0, modelFor(r, "floor").code), `วาง ${r.name}`), `วาง ${r.name} แล้ว`);
    if (ok) deps.select(r.id);
    return ok !== null;
  }

  function middle(t: AssetType | undefined): { x: number; y: number } | null {
    const d = deps.detail();
    return d ? nearestClear(d.floor, d.floor.width_m / 2, d.floor.depth_m / 2, (x, y) => !blocked(t, x, y)) : null;
  }
  async function addNearMiddle(t: AssetType, name?: string): Promise<void> { const p = middle(t); if (p) await addAt(t.code, p.x, p.y, name); }
  async function placeNearMiddle(r: AssetRow): Promise<void> { const p = middle(deps.types.get(r.type_code)); if (p) await placeAt(r, p.x, p.y); }

  // ---- the selected device

  const onFloor = (id: string): { p: Placement; t: AssetType | undefined; name: string; look: string } | null => {
    const pa = deps.detail()?.assets.find((a) => a.asset.id === id);
    return pa && pa.placement.mode === "floor"
      ? { p: pa.placement, t: deps.types.get(pa.asset.type_code), name: pa.asset.name, look: modelFor(pa.asset, "floor").code } : null;
  };

  /** dragged to (x, y) in 3D or 2D */
  async function moveTo(id: string, x: number, y: number): Promise<void> {
    const cur = onFloor(id);
    if (!cur) return;
    if (blocked(cur.t, x, y)) { deps.say(WALL_MSG); await deps.reload(); return; }
    const onDesks = !cur.t?.is_container && cur.look !== "mfp"; // racks and copiers stand on the floor
    const m = mountOnDrop(cur.p.mount, onDesks ? surfaceAt(deps.detail()?.fixtures ?? [], x, y) : null)
      ?? { mount: cur.p.mount, z_m: cur.p.z_m ?? 0 };
    await run(() => cmd.place(id, cur.p, { ...floorBody(cur.t, x, y, cur.p.rotation_deg ?? 0), ...m }, `ย้าย ${cur.name}`),
      m.mount === "desk" ? "วางบนโต๊ะแล้ว" : "ย้ายแล้ว");
  }

  async function rotate(id: string): Promise<void> {
    const cur = onFloor(id);
    if (!cur) return;
    const { p } = cur;
    await run(() => cmd.place(id, p, { mode: "floor", floor_id: p.floor_id, x_m: p.x_m, y_m: p.y_m, z_m: p.z_m ?? 0, mount: p.mount,
      rotation_deg: ((p.rotation_deg ?? 0) + 90) % 360 }, `หมุน ${cur.name}`), "หมุนแล้ว");
  }

  /** Delete: off the plan, still in the register (back in the "ยังไม่ได้วาง" list) */
  async function takeOff(id: string): Promise<void> {
    const cur = onFloor(id);
    if (!cur) return;
    deps.select(null);
    await run(() => cmd.place(id, cur.p, { mode: "unplaced" }, `เอา ${cur.name} ออกจากผัง`),
      `เอา ${cur.name} ออกจากผังแล้ว — ยังอยู่ในทะเบียน (Ctrl+Z เพื่อวางคืน)`);
  }

  /** Ctrl+D: another device of the same kind beside it (codes that must be unique are not copied) */
  async function duplicate(id: string): Promise<void> {
    const cur = onFloor(id);
    const d = deps.detail();
    if (!cur || !d || !deps.canAdd) return;
    const a = await floorsApi.asset(id);
    const x0 = cur.p.x_m ?? 0, y0 = cur.p.y_m ?? 0;
    const at = nearestClear(d.floor, snap(x0 + COPY_OFFSET), snap(y0 + COPY_OFFSET), (x, y) => !blocked(cur.t, x, y));
    if (!at) return;
    const made = await run(() => cmd.create(copyBody(a), floorBody(cur.t, at.x, at.y, cur.p.rotation_deg ?? 0), `ทำซ้ำ ${a.name}`),
      `เพิ่ม ${a.name} (สำเนา) แล้ว — ใส่รหัสทรัพย์สิน/serial/IP ของเครื่องใหม่ในแท็บทรัพย์สิน`);
    if (made) deps.select(made.id);
  }

  // Keys, drops and clicks run one after another (one queue for plan, decor and devices), each on the selection
  // as it is by then.
  function later(fn: () => Promise<unknown>): void { void deps.history.serial(fn); }
  const withSel = (fn: (id: string) => Promise<void>) => later(async () => { const id = deps.selected(); if (id) await fn(id); });

  /** Keys for the selected device in the arrange mode (3D or 2D). True when handled. */
  function key(e: KeyboardEvent): boolean {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && (k === "z" || k === "y")) { e.preventDefault(); later(() => (k === "y" || e.shiftKey ? deps.redo() : deps.undo())); return true; }
    const id = deps.selected();
    if (!id || !onFloor(id)) return false;
    if (!mod && k === "r") { e.preventDefault(); withSel(rotate); return true; }
    if (!mod && (e.key === "Delete" || e.key === "Backspace")) { e.preventDefault(); withSel(takeOff); return true; }
    if (mod && k === "d" && deps.canAdd) { e.preventDefault(); withSel(duplicate); return true; }
    return false;
  }

  // ---- dragging cards over the plan

  const accepts = (ev: DragEvent) => deps.editing() && dragging !== null
    && (ev.dataTransfer?.types.some((t) => t === ASSET_MIME || t === TYPE_MIME) ?? true);
  const leaving = (ev: DragEvent, host: HTMLElement) => !(ev.relatedTarget instanceof Node && host.contains(ev.relatedTarget));
  const typeOf = (d: DeviceDrag) => (d.kind === "type" ? d.type : deps.types.get(d.row.type_code));
  /** the model and size it will have on the floor (a client UPS, a copier…) */
  function lookOf(d: DeviceDrag, t: AssetType): { code: string; size: [number, number, number] } {
    const m = modelFor(d.kind === "type" ? { type_code: t.code, name: d.name ?? null } : d.row, "floor");
    return { code: m.code, size: m.size ?? [t.default_w_m, t.default_h_m, t.default_d_m] };
  }
  function drop(d: DeviceDrag, x: number, y: number): Promise<boolean> {
    return d.kind === "type" ? addAt(d.type.code, x, y, d.name) : placeAt(d.row, x, y);
  }

  deps.sceneHost.addEventListener("dragover", (ev) => {
    const s = deps.scene(), d = dragging;
    if (!s || !d || !accepts(ev)) return;
    ev.preventDefault();
    const p = s.floorPointAt(ev.clientX, ev.clientY);
    const t = typeOf(d);
    if (!p || !t) { s.setGhost(null); return; }
    const look = lookOf(d, t);
    s.setGhost({ model: look.code, device: true, size: look.size, x: p.x, y: p.y,
      z: mountFor(t, p.x, p.y, look.code).z_m, rotation_deg: 0, bad: blocked(t, p.x, p.y) });
  });
  deps.sceneHost.addEventListener("dragleave", (ev) => { if (leaving(ev, deps.sceneHost)) deps.scene()?.setGhost(null); });
  deps.sceneHost.addEventListener("drop", (ev) => {
    const s = deps.scene(), d = dragging;
    if (!s || !d || !accepts(ev)) return;
    ev.preventDefault();
    dragging = null;
    const p = s.floorPointAt(ev.clientX, ev.clientY);
    if (!p) { s.setGhost(null); return; }
    s.dropGhost(); // settles onto the floor; the reload replaces it with the real thing
    later(async () => { if (!(await drop(d, p.x, p.y))) s.setGhost(null); });
  });

  deps.planHost.addEventListener("dragover", (ev) => {
    const v = deps.plan(), d = dragging;
    if (!v || !d || !accepts(ev)) return;
    ev.preventDefault();
    const p = v.pointAt(ev.clientX, ev.clientY);
    const t = typeOf(d);
    v.setGhost(p && t ? { x_m: p[0], y_m: p[1], w_m: t.default_w_m, d_m: t.default_d_m, rotation_deg: 0, bad: blocked(t, p[0], p[1]) } : null);
  });
  deps.planHost.addEventListener("dragleave", (ev) => { if (leaving(ev, deps.planHost)) deps.plan()?.setGhost(null); });
  deps.planHost.addEventListener("drop", (ev) => {
    const v = deps.plan(), d = dragging;
    if (!v || !d || !accepts(ev)) return;
    ev.preventDefault();
    dragging = null;
    const p = v.pointAt(ev.clientX, ev.clientY);
    v.setGhost(null);
    if (p) later(() => drop(d, p[0], p[1]));
  });

  return {
    panel: fp,
    el: panel.el,
    button,
    setOpen,
    get open() { return open; },
    /** open because the user asked for it (the 3D arrange mode also opens it by itself) */
    get openedByUser() { return open && byUser; },
    key,
    /** dragged in 3D or 2D (queued behind anything still saving) */
    moveTo: (id: string, x: number, y: number) => later(() => moveTo(id, x, y)),
    /** arrange mode on/off. It opens by itself only in 3D on a big screen (it replaced the old chip palette there);
     *  in the 2D editor and on phones it waits for its button, so the plan stays clear. */
    editChanged(on: boolean, threeD: boolean): void {
      if (!on) setOpen(false);
      else if (threeD && !open && (typeof matchMedia !== "function" || !matchMedia("(max-width: 860px)").matches)) { byUser = false; setOpen(true); }
    },
  };
}
