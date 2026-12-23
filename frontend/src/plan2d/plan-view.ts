/**
 * 2D floor plan (SVG). View mode: pan/zoom, click equipment. Edit mode: draw and change rooms and fixtures.
 * The view never saves anything itself — it reports gestures through `PlanHandlers`.
 */
import type { StatusName } from "../api/monitor";
import { STATUS_TH } from "../lib/status";
import { mountOnDrop, surfaceAt } from "../lib/surface";
import type { AssetType, Fixture, FloorDetail, Room } from "../api/types";
import { snap } from "../lib/edit";
import { rackDepth, roomLabelAt } from "../lib/plan3d";
import { pts, s } from "../lib/svg";
import { typeIcon } from "../lib/icons";
import { icon } from "../ui/kit/icon";
import {
  type Box, type Pt, type ViewBox, clampPoint, clampPolygonDelta, clientToPlan, fitViewBox, insertVertex,
  metresPerPixel, moveVertex, nearestEdge, orthogonal, rectFixture, removeVertex, segmentFixture, segmentOf,
  translatePolygon, zoomViewBox,
} from "./geometry";
import { FIXTURE_KINDS, fixtureText } from "./kinds";
import { byId } from "../scene/decor/catalog";
import { overlapsWall } from "../lib/decor-place";

/** a catalog item being dragged over the plan; `bad` = it would stand in a wall */
export interface Ghost { x_m: number; y_m: number; w_m: number; d_m: number; rotation_deg: number; bad: boolean }

export type Tool = "select" | "room" | keyof typeof FIXTURE_KINDS;
export type Selection = { type: "room" | "fixture" | "asset"; id: string } | null;

export interface PlanHandlers {
  onPickAsset(id: string | null): void;
  onSelect(sel: Selection): void;
  onMoveAsset(id: string, x: number, y: number): void;
  onCreateRoom(polygon: Pt[]): void;
  onCreateFixture(kind: string, box: Box): void;
  onUpdateRoom(room: Room, changes: Partial<Room>): void;
  onUpdateFixture(fixture: Fixture, changes: Partial<Fixture>): void;
}

type Drag =
  | { mode: "pan"; start: [number, number]; vb: ViewBox }
  | { mode: "room"; id: string; start: Pt; orig: Pt[] }
  | { mode: "vertex"; id: string; i: number; orig: Pt[] }
  | { mode: "fixture"; id: string; start: Pt; orig: Pt }
  | { mode: "end"; id: string; end: 0 | 1 }
  | { mode: "asset"; id: string; start: Pt; orig: Pt }
  | { mode: "label"; id: string; start: Pt; orig: Pt };

const CLICK_PX = 4;
/** an automatic room label sits this far under the room's top edge (the 3D view uses the same spot) */
export const LABEL_BELOW = 0.6;
const LINEAR = new Set(["wall", "glass_wall", "partition", "door", "opening", "window"]);

export class PlanView {
  readonly el: SVGSVGElement;
  private detail: FloorDetail | null = null;
  /** monitoring status per asset (Task 14b): a small mark on the device */
  private statuses = new Map<string, StatusName>();
  /** the far ends of the open device's cables */
  private marked = new Set<string>();
  private types = new Map<string, AssetType>();
  private vb: ViewBox = { x: 0, y: 0, w: 10, h: 10 };
  private editing = false;
  private tool: Tool = "select";
  private sel: Selection = null;
  private drag: Drag | null = null;
  private downAt: [number, number] = [0, 0];
  // what was under the pointer on press: with pointer capture, pointerup is delivered to the <svg> itself
  private downTarget: { k: string; id: string; i: number } | null = null;
  private moved = false;
  private draft: Pt[] = [];        // room corners, or the first click of a segment/rect
  private hover: Pt | null = null;
  private shift = false;
  private showLabels = true;
  private ghost: Ghost | null = null;
  // live geometry while dragging (not yet saved)
  private roomOverride = new Map<string, Pt[]>();
  private fixtureOverride = new Map<string, Partial<Fixture>>();
  private assetOverride = new Map<string, Pt>();
  private labelOverride = new Map<string, Pt>();

  constructor(host: HTMLElement, private readonly on: PlanHandlers) {
    this.el = s("svg", { class: "plan2d", role: "img", "aria-label": "ผังชั้น 2 มิติ", preserveAspectRatio: "xMidYMid meet" });
    host.append(this.el);
    this.el.addEventListener("pointerdown", (e) => this.down(e));
    this.el.addEventListener("pointermove", (e) => this.move(e));
    this.el.addEventListener("pointerup", (e) => this.up(e));
    this.el.addEventListener("pointercancel", () => this.cancelDrag());
    this.el.addEventListener("dblclick", (e) => this.dblclick(e));
    this.el.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.vb = zoomViewBox(this.vb, Math.exp(e.deltaY * 0.0015), this.at(e));
      this.applyViewBox();
    }, { passive: false });
  }

  // ---- public API ----

  load(d: FloorDetail, types: Map<string, AssetType>): void {
    const first = !this.detail || this.detail.floor.id !== d.floor.id;
    this.detail = d;
    this.types = types;
    this.roomOverride.clear();
    this.fixtureOverride.clear();
    this.assetOverride.clear();
    this.labelOverride.clear();
    if (this.sel && this.sel.type !== "asset" && !this.find(this.sel)) this.setSel(null);
    if (first) this.fit();
    this.render();
  }

  fit(): void {
    if (!this.detail) return;
    this.vb = fitViewBox(this.detail.floor, 1);
    this.applyViewBox();
  }

  zoom(dir: 1 | -1): void {
    this.vb = zoomViewBox(this.vb, dir > 0 ? 1.25 : 0.8, [this.vb.x + this.vb.w / 2, this.vb.y + this.vb.h / 2]);
    this.applyViewBox();
  }

  setMarked(assetIds: string[]): void {
    this.marked = new Set(assetIds);
    this.render();
  }

  setStatuses(next: Map<string, StatusName>): void {
    this.statuses = next;
    this.render();
  }

  setLabels(on: boolean): void {
    this.showLabels = on;
    this.render();
  }

  /** "ซ่อนของแต่ง": equipment only */
  setDecorVisible(on: boolean): void {
    this.el.classList.toggle("no-decor", !on);
  }

  setGhost(g: Ghost | null): void {
    this.ghost = g;
    this.render();
  }

  /** plan point under the pointer, snapped to 5 cm and kept on the floor */
  pointAt(clientX: number, clientY: number): Pt | null {
    return this.detail ? this.snapped({ clientX, clientY }) : null;
  }

  setEditMode(on: boolean): void {
    this.editing = on;
    this.setTool("select");
    if (!on && this.sel?.type !== "asset") this.setSel(null);
    this.render();
  }

  setTool(t: Tool): void {
    this.tool = t;
    this.draft = [];
    this.el.dataset["tool"] = t;
    this.render();
  }

  get currentTool(): Tool { return this.tool; }
  get selection(): Selection { return this.sel; }

  /** Select from outside (asset list, after creating something…). */
  select(sel: Selection): void {
    this.sel = sel;
    this.render();
  }

  /** Keyboard shortcuts that belong to the plan. Returns true when handled. */
  key(e: KeyboardEvent): boolean {
    if (e.key === "Escape") {
      if (this.drag && this.drag.mode !== "pan") { this.cancelDrag(); return true; } // put it back, save nothing
      if (this.draft.length) { this.draft = []; this.render(); return true; }
      if (this.tool !== "select") { this.setTool("select"); return true; }
      if (this.sel) { this.setSel(null); return true; }
      return false;
    }
    if (this.tool === "room" && e.key === "Enter") { this.finishRoom(); return true; }
    if (this.tool === "room" && e.key === "Backspace" && this.draft.length) {
      this.draft.pop();
      this.render();
      return true;
    }
    return false;
  }

  // ---- geometry helpers ----

  private at(e: { clientX: number; clientY: number }): Pt {
    return clientToPlan(this.vb, this.el.getBoundingClientRect(), e.clientX, e.clientY);
  }

  private snapped(e: { clientX: number; clientY: number }): Pt {
    const [x, y] = this.at(e);
    const p: Pt = [snap(x), snap(y)];
    return this.detail ? clampPoint(p, this.detail.floor) : p;
  }

  private mpp(): number {
    return metresPerPixel(this.vb, this.el.getBoundingClientRect());
  }

  private applyViewBox(): void {
    this.el.setAttribute("viewBox", `${this.vb.x} ${this.vb.y} ${this.vb.w} ${this.vb.h}`);
  }

  private find(sel: NonNullable<Selection>): Room | Fixture | undefined {
    const d = this.detail;
    if (!d) return undefined;
    return sel.type === "room" ? d.rooms.find((r) => r.id === sel.id) : d.fixtures.find((f) => f.id === sel.id);
  }

  private room(id: string): Room | undefined { return this.detail?.rooms.find((r) => r.id === id); }
  private fixture(id: string): Fixture | undefined { return this.detail?.fixtures.find((f) => f.id === id); }

  private setSel(sel: Selection): void {
    this.sel = sel;
    this.on.onSelect(sel);
    this.render();
  }

  // ---- pointer ----

  private target(e: Event): { k: string; id: string; i: number } | null {
    const el = (e.target as Element | null)?.closest?.("[data-k]");
    if (!el) return null;
    return { k: el.getAttribute("data-k") ?? "", id: el.getAttribute("data-id") ?? "", i: Number(el.getAttribute("data-i") ?? 0) };
  }

  private down(e: PointerEvent): void {
    if (e.button !== 0 || !this.detail) return;
    this.downAt = [e.clientX, e.clientY];
    this.moved = false;
    this.shift = e.shiftKey;
    const t = this.target(e);
    this.downTarget = t;
    const p = this.at(e);
    try { this.el.setPointerCapture(e.pointerId); } catch { /* jsdom */ }

    if (this.editing && this.tool !== "select") return; // drawing is handled on pointerup (click)

    if (this.editing && t) {
      if (t.k === "vertex") {
        const r = this.room(t.id);
        if (r) this.drag = { mode: "vertex", id: t.id, i: t.i, orig: r.polygon };
        return;
      }
      if (t.k === "end") { this.drag = { mode: "end", id: t.id, end: t.i ? 1 : 0 }; return; }
      if (t.k === "rlabel") { // a room's name label: small, so it drags without selecting the room first
        const r = this.room(t.id);
        if (r) { const c = roomLabelAt(r, LABEL_BELOW); this.drag = { mode: "label", id: t.id, start: p, orig: [c.x, c.y] }; }
        return;
      }
      // rooms are big: only a room that is already selected moves, so dragging across one still pans
      if (t.k === "room" && this.sel?.type === "room" && this.sel.id === t.id) {
        const r = this.room(t.id);
        if (r) this.drag = { mode: "room", id: t.id, start: p, orig: r.polygon };
        return;
      }
      if (t.k === "fixture") {
        const f = this.fixture(t.id);
        if (f) this.drag = { mode: "fixture", id: t.id, start: p, orig: [f.x_m, f.y_m] };
        return;
      }
      if (t.k === "asset") {
        const pa = this.detail.assets.find((a) => a.asset.id === t.id);
        if (pa?.placement.x_m != null && pa.placement.y_m != null) {
          this.drag = { mode: "asset", id: t.id, start: p, orig: [pa.placement.x_m, pa.placement.y_m] };
        }
        return;
      }
    }
    if (!this.editing && t?.k === "asset") return; // click picks on pointerup
    this.drag = { mode: "pan", start: [e.clientX, e.clientY], vb: { ...this.vb } };
  }

  private move(e: PointerEvent): void {
    this.shift = e.shiftKey;
    if (this.editing && this.tool !== "select") {
      this.hover = this.snapped(e);
      if (this.draft.length) this.render();
      return;
    }
    const d = this.drag;
    if (!d || !this.detail) return;
    if (!this.moved && Math.hypot(e.clientX - this.downAt[0], e.clientY - this.downAt[1]) < CLICK_PX) return;
    this.moved = true;
    const f = this.detail.floor;

    if (d.mode === "pan") {
      const k = this.mpp();
      const r = (v: number) => Math.round(v * 1e4) / 1e4;
      this.vb = { ...d.vb, x: r(d.vb.x - (e.clientX - d.start[0]) * k), y: r(d.vb.y - (e.clientY - d.start[1]) * k) };
      this.applyViewBox();
      return;
    }
    const p = this.at(e);
    if (d.mode === "room") {
      const [dx, dy] = clampPolygonDelta(d.orig, f, snap(p[0] - d.start[0]), snap(p[1] - d.start[1]));
      this.roomOverride.set(d.id, translatePolygon(d.orig, dx, dy));
    } else if (d.mode === "vertex") {
      this.roomOverride.set(d.id, moveVertex(d.orig, d.i, this.snapped(e), f));
    } else if (d.mode === "fixture") {
      const q = clampPoint([snap(d.orig[0] + p[0] - d.start[0]), snap(d.orig[1] + p[1] - d.start[1])], f);
      this.fixtureOverride.set(d.id, { x_m: q[0], y_m: q[1] });
    } else if (d.mode === "end") {
      const fx = this.fixture(d.id);
      if (!fx) return;
      const ends = segmentOf(fx);
      const other = ends[d.end ? 0 : 1];
      let q = this.snapped(e);
      if (e.shiftKey) q = orthogonal(other, q);
      const a = d.end ? other : q;
      const b = d.end ? q : other;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= 0.05) this.fixtureOverride.set(d.id, segmentFixture(a, b, fx.d_m));
    } else if (d.mode === "label") {
      this.labelOverride.set(d.id, clampPoint([snap(d.orig[0] + p[0] - d.start[0]), snap(d.orig[1] + p[1] - d.start[1])], f));
    } else if (d.mode === "asset") {
      this.assetOverride.set(d.id, clampPoint([snap(d.orig[0] + p[0] - d.start[0]), snap(d.orig[1] + p[1] - d.start[1])], f));
    }
    this.render();
  }

  /** the desk/cabinet a device being dragged would be put on (same rule as saving, lib/surface.ts) */
  private dropSurface(): string | null {
    const d = this.drag;
    if (!this.detail || d?.mode !== "asset") return null;
    const at = this.assetOverride.get(d.id);
    const pa = this.detail.assets.find((a) => a.asset.id === d.id);
    if (!at || !pa || this.types.get(pa.asset.type_code)?.is_container) return null;
    const surface = surfaceAt(this.detail.fixtures, at[0], at[1]);
    return mountOnDrop(pa.placement.mount, surface)?.mount === "desk" ? surface?.fixtureId ?? null : null;
  }

  private up(e: PointerEvent): void {
    try { this.el.releasePointerCapture(e.pointerId); } catch { /* jsdom */ }
    const d = this.drag;
    this.drag = null;
    if (!this.detail) return;

    if (this.editing && this.tool !== "select") {
      if (Math.hypot(e.clientX - this.downAt[0], e.clientY - this.downAt[1]) < CLICK_PX) this.drawClick(e);
      return;
    }
    if (this.moved) { if (d) this.commitDrag(d); return; } // no drag left = Esc took it back

    // a click
    const t = this.downTarget;
    if (t?.k === "asset") {
      this.sel = { type: "asset", id: t.id };
      this.on.onPickAsset(t.id);
      this.render();
      return;
    }
    if (!this.editing) {
      if (this.sel) { this.sel = null; this.on.onPickAsset(null); this.render(); }
      return;
    }
    if (t?.k === "room" || t?.k === "fixture") this.setSel({ type: t.k, id: t.id });
    else if (t?.k !== "vertex" && t?.k !== "end") this.setSel(null);
  }

  private cancelDrag(): void {
    this.drag = null;
    this.roomOverride.clear();
    this.fixtureOverride.clear();
    this.assetOverride.clear();
    this.labelOverride.clear();
    this.render();
  }

  /** a placed label rides along while its room is dragged whole; an automatic one is worked out from the shape */
  private labelAt(r: Room, poly: Pt[]): Pt {
    const own = this.labelOverride.get(r.id);
    if (own) return own;
    const d = this.drag;
    const [a, b] = [poly[0], r.polygon[0]];
    const shift: Pt = d?.mode === "room" && d.id === r.id && a && b ? [a[0] - b[0], a[1] - b[1]] : [0, 0];
    const c = roomLabelAt({ ...r, polygon: poly }, LABEL_BELOW);
    return r.label_x_m !== null ? [c.x + shift[0], c.y + shift[1]] : [c.x, c.y];
  }

  /** a placed label moved by as much as its room was (kept on the floor); nothing for an automatic one */
  private labelAlong(r: Room, poly: Pt[]): Partial<Room> {
    const [a, b] = [poly[0], r.polygon[0]];
    if (r.label_x_m === null || r.label_y_m === null || !a || !b || !this.detail) return {};
    const [x, y] = clampPoint([snap(r.label_x_m + a[0] - b[0]), snap(r.label_y_m + a[1] - b[1])], this.detail.floor);
    return { label_x_m: x, label_y_m: y };
  }

  private commitDrag(d: Drag): void {
    if (d.mode === "room" || d.mode === "vertex") {
      const r = this.room(d.id);
      const poly = this.roomOverride.get(d.id);
      if (r && poly && JSON.stringify(poly) !== JSON.stringify(r.polygon)) {
        // moving the whole room takes a placed label with it (one save); a corner leaves it where it is
        this.on.onUpdateRoom(r, { polygon: poly, ...(d.mode === "room" ? this.labelAlong(r, poly) : {}) });
      } else this.roomOverride.delete(d.id);
      if (d.mode === "room") this.setSel({ type: "room", id: d.id });
    } else if (d.mode === "fixture" || d.mode === "end") {
      const f = this.fixture(d.id);
      const ch = this.fixtureOverride.get(d.id);
      if (f && ch) this.on.onUpdateFixture(f, ch);
      this.setSel({ type: "fixture", id: d.id });
    } else if (d.mode === "label") {
      const r = this.room(d.id);
      const q = this.labelOverride.get(d.id);
      if (r && q && (q[0] !== d.orig[0] || q[1] !== d.orig[1])) this.on.onUpdateRoom(r, { label_x_m: q[0], label_y_m: q[1] });
      else this.labelOverride.delete(d.id);
    } else if (d.mode === "asset") {
      const q = this.assetOverride.get(d.id);
      if (q) this.on.onMoveAsset(d.id, q[0], q[1]);
    }
    this.render();
  }

  private dblclick(e: MouseEvent): void {
    if (!this.editing || !this.detail) return;
    if (this.tool === "room") { this.finishRoom(); return; }
    if (this.tool !== "select") return;
    const t = this.target(e);
    if (t?.k === "vertex") {
      const r = this.room(t.id);
      const poly = r && removeVertex(r.polygon, t.i);
      if (r && poly) this.on.onUpdateRoom(r, { polygon: poly });
    } else if (t?.k === "room" && this.sel?.type === "room" && this.sel.id === t.id) {
      const r = this.room(t.id);
      if (!r) return;
      const p = this.snapped(e);
      this.on.onUpdateRoom(r, { polygon: insertVertex(r.polygon, nearestEdge(r.polygon, p), p) });
    }
  }

  // ---- drawing ----

  private drawClick(e: PointerEvent): void {
    const kind = this.tool;
    let p = this.snapped(e);
    if (kind === "room") {
      const first = this.draft[0];
      if (first && this.draft.length >= 3 && Math.hypot(p[0] - first[0], p[1] - first[1]) < 10 * this.mpp()) {
        this.finishRoom();
        return;
      }
      const last = this.draft.at(-1);
      if (last && e.shiftKey) p = orthogonal(last, p);
      if (!last || last[0] !== p[0] || last[1] !== p[1]) this.draft.push(p);
      this.render();
      return;
    }
    const info = FIXTURE_KINDS[kind];
    if (!info) return;
    if (info.gesture === "point") {
      this.on.onCreateFixture(kind, { x_m: p[0], y_m: p[1], w_m: info.w ?? info.d, d_m: info.d, rotation_deg: 0 });
      return;
    }
    const a = this.draft[0];
    if (!a) { this.draft = [p]; this.hover = p; this.render(); return; }
    if (info.gesture === "segment" && e.shiftKey) p = orthogonal(a, p);
    const box = info.gesture === "segment" ? segmentFixture(a, p, info.d) : rectFixture(a, p);
    this.draft = [];
    if (box.w_m < 0.05 || (info.gesture === "rect" && box.d_m < 0.05)) { this.render(); return; }
    this.on.onCreateFixture(kind, box);
    this.render();
  }

  private finishRoom(): void {
    const poly = this.draft;
    this.draft = [];
    if (poly.length >= 3) this.on.onCreateRoom(poly);
    this.render();
  }

  // ---- render ----

  render(): void {
    const d = this.detail;
    if (!d) { this.el.replaceChildren(); return; }
    const f = d.floor;
    this.el.classList.toggle("editing", this.editing);
    const layers: SVGElement[] = [];

    // grid (1 m) + floor
    layers.push(s("defs", {},
      s("pattern", { id: "p2-grid", width: 1, height: 1, patternUnits: "userSpaceOnUse" },
        s("path", { d: "M 1 0 L 0 0 0 1", class: "p2-grid" }))));
    layers.push(s("rect", { x: 0, y: 0, width: f.width_m, height: f.depth_m, class: "p2-floor" }));

    const img = d.plan_image;
    if (img) {
      layers.push(s("image", { href: img.url, x: img.x_m, y: img.y_m, width: img.width_m, height: img.depth_m,
        opacity: img.opacity, preserveAspectRatio: "none", class: "p2-bg" }));
    }
    layers.push(s("rect", { x: 0, y: 0, width: f.width_m, height: f.depth_m, fill: "url(#p2-grid)", class: "p2-gridfill" }));

    // rooms
    for (const r of d.rooms) {
      const poly = this.roomOverride.get(r.id) ?? r.polygon;
      const sel = this.sel?.type === "room" && this.sel.id === r.id;
      layers.push(s("polygon", { points: pts(poly), class: "p2-room" + (sel ? " sel" : ""), "data-k": "room", "data-id": r.id,
        style: r.color ? `--room:${r.color}` : null }));
    }
    // fixtures
    const dropOn = this.dropSurface();
    for (const x of d.fixtures) {
      const fx = { ...x, ...this.fixtureOverride.get(x.id) };
      const sel = this.sel?.type === "fixture" && this.sel.id === x.id;
      const entry = typeof fx.props["model"] === "string" ? byId(fx.props["model"]) : undefined;
      const bad = Boolean(entry && !entry.onWall && this.fixtureOverride.has(x.id) && overlapsWall(fx, d.fixtures));
      const g = s("g", { transform: `translate(${fx.x_m} ${fx.y_m}) rotate(${fx.rotation_deg})`,
        class: `p2-fx k-${fx.kind}` + (sel ? " sel" : "") + (x.id === dropOn ? " drop" : "") + (bad ? " bad" : ""), "data-k": "fixture", "data-id": x.id });
      if (entry) g.append(s("title", {}, entry.th)); // the model's name on hover
      if (fx.kind === "label") {
        g.append(s("rect", { x: -fx.w_m / 2, y: -fx.d_m / 2, width: fx.w_m, height: fx.d_m, class: "p2-hit" }),
          s("text", { class: "p2-ltext", "font-size": 0.32, "text-anchor": "middle", "dominant-baseline": "central" },
            fixtureText("label", fx.props) || "ป้าย"));
      } else {
        g.append(s("rect", { x: -fx.w_m / 2, y: -fx.d_m / 2, width: fx.w_m, height: fx.d_m, class: "p2-shape" }));
        if (fx.kind === "door") {
          g.append(s("path", { d: `M ${-fx.w_m / 2} ${-fx.d_m / 2} A ${fx.w_m} ${fx.w_m} 0 0 1 ${fx.w_m / 2} ${-fx.d_m / 2 - fx.w_m}`, class: "p2-swing" }));
        }
        const t = fixtureText(fx.kind, fx.props);
        if (t && this.showLabels) {
          g.append(s("text", { class: "p2-ftext", "font-size": 0.26, "text-anchor": "middle", "dominant-baseline": "central",
            transform: `rotate(${-fx.rotation_deg})` }, t));
        }
      }
      layers.push(g);
    }
    // room names on top of fixtures
    if (this.showLabels) {
      for (const r of d.rooms) {
        const poly = this.roomOverride.get(r.id) ?? r.polygon;
        const [x, y] = this.labelAt(r, poly);
        layers.push(s("text", { x, y, class: "p2-rname" + (this.editing ? " drag" : ""), "font-size": 0.38, "text-anchor": "middle",
          "data-k": "rlabel", "data-id": r.id }, r.name));
      }
    }

    // equipment
    for (const { asset, placement: p } of d.assets) {
      if (p.mode !== "floor" || p.x_m === null || p.y_m === null) continue;
      const [x, y] = this.assetOverride.get(asset.id) ?? [p.x_m, p.y_m];
      const t = this.types.get(asset.type_code);
      const isRack = asset.id in d.racks;
      const sel = this.sel?.type === "asset" && this.sel.id === asset.id;
      const g = s("g", { class: "p2-asset" + (sel ? " sel" : "") + (this.marked.has(asset.id) ? " linked" : ""), "data-k": "asset", "data-id": asset.id, transform: `translate(${x} ${y})`,
        style: `--c:${t?.color ?? "#94a3b8"}` });
      const st = this.statuses.get(asset.id);
      g.append(s("title", {}, st ? `${asset.name} — ${STATUS_TH[st]}` : asset.name));
      if (isRack && t) {
        const dep = rackDepth(d.racks[asset.id] ?? null, t.default_d_m);
        g.append(s("rect", { x: -t.default_w_m / 2, y: -dep / 2, width: t.default_w_m, height: dep,
          transform: `rotate(${p.rotation_deg ?? 0})`, class: "p2-rack" }));
      } else {
        g.append(s("circle", { r: 0.28, class: "p2-dot" }));
      }
      const ic = icon(typeIcon(asset.type_code), { className: "p2-icon" });
      for (const [k, v] of [["x", -0.17], ["y", -0.17], ["width", 0.34], ["height", 0.34]] as const) ic.setAttribute(k, String(v));
      g.append(ic);
      if (st) g.append(s("circle", { cx: 0.22, cy: -0.22, r: 0.1, class: "p2-st " + st }));
      if (this.showLabels) g.append(s("text", { y: 0.62, "font-size": 0.24, "text-anchor": "middle", class: "p2-aname" }, asset.name));
      layers.push(g);
    }

    // selection handles
    if (this.editing && this.sel) {
      const k = this.mpp();
      if (this.sel.type === "room") {
        const r = this.room(this.sel.id);
        const poly = r ? this.roomOverride.get(r.id) ?? r.polygon : [];
        poly.forEach(([x, y], i) => layers.push(s("circle", { cx: x, cy: y, r: 6 * k, class: "p2-handle", "data-k": "vertex", "data-id": this.sel?.id, "data-i": i },
          s("title", {}, "ลากเพื่อย้ายมุม · ดับเบิลคลิกเพื่อลบมุม"))));
      } else if (this.sel.type === "fixture") {
        const x = this.fixture(this.sel.id);
        if (x && LINEAR.has(x.kind)) {
          segmentOf({ ...x, ...this.fixtureOverride.get(x.id) }).forEach(([px, py], i) =>
            layers.push(s("circle", { cx: px, cy: py, r: 6 * k, class: "p2-handle", "data-k": "end", "data-id": x.id, "data-i": i },
              s("title", {}, "ลากเพื่อปรับความยาว/ทิศทาง (กด Shift = แนวตรง)"))));
        }
      }
    }

    // drawing preview
    if (this.editing && this.tool !== "select" && this.draft.length) {
      const hov = this.hover;
      if (this.tool === "room") {
        const line = hov ? [...this.draft, this.shift ? orthogonal(this.draft.at(-1) as Pt, hov) : hov] : this.draft;
        layers.push(s("polyline", { points: pts(line), class: "p2-draft" }));
        this.draft.forEach(([x, y]) => layers.push(s("circle", { cx: x, cy: y, r: 4 * this.mpp(), class: "p2-draft-pt" })));
      } else if (hov) {
        const a = this.draft[0] as Pt;
        const info = FIXTURE_KINDS[this.tool];
        if (info?.gesture === "rect") {
          const b = rectFixture(a, hov);
          layers.push(s("rect", { x: b.x_m - b.w_m / 2, y: b.y_m - b.d_m / 2, width: b.w_m, height: b.d_m, class: "p2-draft" }));
        } else {
          const b = this.shift ? orthogonal(a, hov) : hov;
          layers.push(s("line", { x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: "p2-draft", "stroke-width": info?.d ?? 0.1 }));
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
          layers.push(s("text", { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 - 0.25, class: "p2-measure", "font-size": 0.28, "text-anchor": "middle" },
            `${len.toFixed(2)} m`));
        }
      }
    }
    const gh = this.ghost;
    if (gh) {
      layers.push(s("rect", { x: -gh.w_m / 2, y: -gh.d_m / 2, width: gh.w_m, height: gh.d_m, "data-ghost": "",
        transform: `translate(${gh.x_m} ${gh.y_m}) rotate(${gh.rotation_deg})`, class: "p2-ghost" + (gh.bad ? " bad" : "") }));
    }
    this.el.replaceChildren(...layers);
    if (!this.el.getAttribute("viewBox")) this.applyViewBox();
  }
}
