/**
 * Game-style decorating, wired into the floor view: the catalog panel, a see-through ghost that
 * follows a dragged card over the 3D or 2D plan (red when it would stand in a wall), and — in the 3D arrange
 * mode — picking a decor item, then R to turn it, Delete to remove it, Ctrl+D to copy it, Ctrl+Z to undo.
 * Every change goes through the plan editor's commands, so it shares one undo history with the 2D editor.
 */
import type { FloorDetail } from "../api/types";
import { DECOR_MIME, decorBody, freeSpot, overlapsWall } from "../lib/decor-place";
import type { PlanView } from "../plan2d/plan-view";
import { type DecorEntry, byId } from "../scene/decor/catalog";
import { decorThumb } from "../scene/decor/thumbs";
import type { FloorScene } from "../scene/floor-scene";
import { createDecorPanel } from "./decor-panel";
import { h } from "../lib/dom";
import { clampToFloor, snap } from "../lib/edit";
import { icon } from "./kit";
import { type FloatingPanel, floatingPanel } from "./kit/floating-panel";
import type { createPlanTools } from "./plan-tools";

type PlanTools = ReturnType<typeof createPlanTools>;

export interface DecorToolsDeps {
  stage: HTMLElement;
  tray: HTMLElement;
  sceneHost: HTMLElement;
  planHost: HTMLElement;
  planTools: PlanTools;
  scene: () => FloorScene | null;
  plan: () => PlanView | null;
  detail: () => FloorDetail | null;
  view: () => "3d" | "2d";
  editing: () => boolean;
}

export function createDecorTools(deps: DecorToolsDeps) {
  let dragging: DecorEntry | null = null;
  let picked: string | null = null; // the decor item chosen in the 3D arrange mode

  const panel = createDecorPanel({
    thumb: decorThumb,
    onAdd: (e) => later(() => addNearMiddle(e)),
    onDrag: (e) => {
      dragging = e;
      if (!e) { deps.scene()?.setGhost(null); deps.plan()?.setGhost(null); }
    },
  });
  const button = h("button", { type: "button", class: "k-btn", id: "decor-btn", "data-size": "sm", "aria-pressed": "false", "aria-label": "ของแต่ง",
    "aria-controls": "decor-panel", title: "แคตตาล็อกของแต่ง: ต้นไม้ ตู้ โต๊ะ ที่นั่ง" }, icon("leaf"), h("span", { class: "lbl" }, "ของแต่ง"));
  let open = false;
  button.addEventListener("click", () => setOpen(!open));
  panel.closeButton.addEventListener("click", () => setOpen(false));

  const fp: FloatingPanel = floatingPanel({ id: "decor", el: panel.el, label: "แคตตาล็อกของแต่ง", icon: "leaf", handle: ".dh",
    container: deps.stage, tray: deps.tray, isOpen: () => open, min: { w: 280, h: 220 }, max: { w: 720, h: 2000 } });
  panel.closeButton.before(fp.minButton);

  function setOpen(on: boolean): void {
    open = on;
    panel.el.hidden = !on;
    button.setAttribute("aria-pressed", String(on));
    if (on) { fp.restore(); fp.front(); panel.focusSearch(); }
  }

  async function addNearMiddle(e: DecorEntry): Promise<void> {
    const d = deps.detail();
    if (!d) return;
    const p = freeSpot(e, d.floor, d.fixtures, d.floor.width_m / 2, d.floor.depth_m / 2);
    if (p) await deps.planTools.addDecor(e, p.x, p.y);
  }

  /** the ghost for a plan point: where it would go and whether it would stand in a wall */
  function ghostAt(e: DecorEntry, x: number, y: number) {
    const d = deps.detail();
    if (!d) return null;
    const b = decorBody(e, d.floor, x, y);
    return { b, bad: !e.onWall && overlapsWall({ ...b, rotation_deg: 0 }, d.fixtures) };
  }

  const accepts = (ev: DragEvent) => deps.editing() && dragging !== null && (ev.dataTransfer?.types.includes(DECOR_MIME) ?? true);
  const leaving = (ev: DragEvent, host: HTMLElement) => !(ev.relatedTarget instanceof Node && host.contains(ev.relatedTarget));

  // 3D
  deps.sceneHost.addEventListener("dragover", (ev) => {
    const s = deps.scene();
    if (!s || !dragging || !accepts(ev)) return;
    ev.preventDefault();
    const p = s.floorPointAt(ev.clientX, ev.clientY);
    const g = p && ghostAt(dragging, p.x, p.y);
    s.setGhost(g ? { model: dragging.id, size: dragging.size, x: g.b.x_m, y: g.b.y_m, z: g.b.z_m ?? 0, rotation_deg: 0, bad: g.bad } : null);
  });
  deps.sceneHost.addEventListener("dragleave", (ev) => { if (leaving(ev, deps.sceneHost)) deps.scene()?.setGhost(null); });
  deps.sceneHost.addEventListener("drop", (ev) => {
    const s = deps.scene(), e = dragging;
    if (!s || !e || !accepts(ev)) return;
    ev.preventDefault();
    const p = s.floorPointAt(ev.clientX, ev.clientY);
    dragging = null;
    if (!p) { s.setGhost(null); return; }
    s.dropGhost(); // settles onto the floor; the reload replaces it with the real thing
    later(async () => { if (!(await deps.planTools.addDecor(e, p.x, p.y))) s.setGhost(null); });
  });

  // 2D
  deps.planHost.addEventListener("dragover", (ev) => {
    const v = deps.plan();
    if (!v || !dragging || !accepts(ev)) return;
    ev.preventDefault();
    const p = v.pointAt(ev.clientX, ev.clientY);
    const g = p && ghostAt(dragging, p[0], p[1]);
    v.setGhost(g ? { ...g.b, rotation_deg: 0, bad: g.bad } : null);
  });
  deps.planHost.addEventListener("dragleave", (ev) => { if (leaving(ev, deps.planHost)) deps.plan()?.setGhost(null); });
  deps.planHost.addEventListener("drop", (ev) => {
    const v = deps.plan(), e = dragging;
    if (!v || !e || !accepts(ev)) return;
    ev.preventDefault();
    const p = v.pointAt(ev.clientX, ev.clientY);
    dragging = null;
    v.setGhost(null);
    if (p) later(() => deps.planTools.addDecor(e, p[0], p[1]));
  });

  /** a placed item dragged in the 3D arrange mode: its ghost follows; let go = the same move as in 2D (undo, walls) */
  function moveDrag(id: string, x: number, y: number, drop: boolean): void {
    const d = deps.detail(), s = deps.scene(), f = d?.fixtures.find((o) => o.id === id);
    const model = f?.props["model"];
    if (!d || !s || !f || typeof model !== "string") return;
    const q = clampToFloor(d.floor, snap(x), snap(y));
    if (drop) {
      if (q.x === f.x_m && q.y === f.y_m) { s.setGhost(null); return; }
      s.dropGhost(); // the reload replaces it with the item in its new place
      deps.planTools.handlers.onUpdateFixture(f, { x_m: q.x, y_m: q.y });
      return;
    }
    const others = d.fixtures.filter((o) => o.id !== f.id);
    const bad = !byId(model)?.onWall && overlapsWall({ ...f, x_m: q.x, y_m: q.y }, others);
    s.setGhost({ model, size: [f.w_m, f.h_m, f.d_m], x: q.x, y: q.y, z: f.z_m, rotation_deg: f.rotation_deg, bad });
  }

  function pick(id: string | null): void {
    picked = id;
    deps.scene()?.selectDecor(id);
  }

  // Keys run one after another: Delete right after Ctrl+D removes the copy, Ctrl+Z right after Delete undoes it.
  const later = (fn: () => Promise<unknown>) => void deps.planTools.history.serial(fn);

  /** Keys in the 3D arrange mode. True when handled. */
  function key(e: KeyboardEvent): boolean {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const t = deps.planTools;
    if (mod && (k === "z" || k === "y")) { e.preventDefault(); later(() => (k === "y" || e.shiftKey ? t.redo() : t.undo())); return true; }
    if (!picked) return false;
    if (!mod && k === "r") { e.preventDefault(); later(async () => { if (picked) await t.rotate(picked); }); return true; }
    if (mod && k === "d") {
      e.preventDefault();
      later(async () => { const n = picked && await t.duplicate(picked); if (n) pick(n); });
      return true;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      later(async () => { const id = picked; pick(null); if (id) await t.removeFixture(id); });
      return true;
    }
    if (e.key === "Escape") { pick(null); return true; }
    return false;
  }

  return {
    panel: fp,
    el: panel.el,
    button,
    setOpen,
    get open() { return open; },
    /** the 3D view reported a click on decor (or on nothing decor) */
    pick: (id: string | null) => pick(id && byId(String(deps.detail()?.fixtures.find((f) => f.id === id)?.props["model"] ?? "")) ? id : null),
    get picked() { return picked; },
    moveDrag,
    key,
    /** arrange mode on/off or view switched */
    editChanged(on: boolean): void {
      if (!on) { pick(null); setOpen(false); }
    },
  };
}
