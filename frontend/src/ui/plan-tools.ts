/**
 * Dock for the 2D plan editor: drawing tools, undo/redo and a properties panel for the selection.
 * Every change is saved immediately through PlanCommands (so it can be undone).
 */
import { ApiError } from "../api/client";
import { floorsApi } from "../api/floors";
import type { Fixture, FloorDetail, Room } from "../api/types";
import { h } from "../lib/dom";
import { FIXTURE_ICON } from "../lib/icons";
import { type IconName, icon } from "./kit";
import { PlanCommands, type FixtureBody, type PlanApi } from "../plan2d/commands";
import type { Box, Pt } from "../plan2d/geometry";
import { History } from "../plan2d/history";
import { FIXTURE_KINDS, ROOM_COLORS, ROOM_KINDS, fixtureText } from "../plan2d/kinds";
import type { PlanHandlers, PlanView, Selection, Tool } from "../plan2d/plan-view";
import { decorBody, duplicateBody, overlapsWall } from "../lib/decor-place";
import { type DecorEntry, byId } from "../scene/decor/catalog";

export interface PlanToolsDeps {
  api: PlanApi;
  view: () => PlanView | null;
  detail: () => FloorDetail | null;
  reload: () => Promise<void>;
  say: (msg: string) => void;
  moveAsset: (id: string, x: number, y: number) => void;
  pickAsset: (id: string | null) => void;
}

/** a catalog item's own name, else the kind's */
export const fixtureLabel = (f: Pick<Fixture, "kind" | "props">): string =>
  (typeof f.props["model"] === "string" ? byId(f.props["model"])?.th : undefined) ?? FIXTURE_KINDS[f.kind]?.label ?? "วัตถุ";
/** a catalog item that may not stand in a wall */
const wallShy = (f: Pick<Fixture, "props">) => {
  const e = typeof f.props["model"] === "string" ? byId(f.props["model"]) : undefined;
  return Boolean(e && !e.onWall);
};
const WALL_MSG = "วางทับผนังไม่ได้ — เลื่อนออกจากผนังก่อน";

const err = (e: unknown) => (e instanceof ApiError ? e.message : "บันทึกไม่สำเร็จ");
const num = (v: string) => (v.trim() === "" ? NaN : Number(v));

export function createPlanTools(deps: PlanToolsDeps) {
  const history = new History();
  const cmd = new PlanCommands(deps.api, history);

  // ---- tool buttons
  const tools: { id: Tool; label: string; icon: IconName }[] = [
    { id: "select", label: "เลือก/ย้าย", icon: "pointer" },
    { id: "room", label: "ห้อง", icon: "pentagon" },
    ...Object.entries(FIXTURE_KINDS).map(([id, k]) => ({ id: id as Tool, label: k.label, icon: FIXTURE_ICON[id] ?? "square" })),
  ];
  const toolBtns = tools.map((t) => {
    const b = h("button", { class: "chip tool", "data-tool": t.id, "aria-pressed": "false" }, icon(t.icon), t.label);
    b.addEventListener("click", () => setTool(t.id));
    return b;
  });
  const hint = h("p", { class: "note hint" });
  const undoBtn = h("button", { class: "btn", id: "undo", disabled: true, title: "เลิกทำ (Ctrl+Z)" }, icon("undo"), "เลิกทำ");
  const redoBtn = h("button", { class: "btn", id: "redo", disabled: true, title: "ทำซ้ำ (Ctrl+Shift+Z)" }, icon("redo"), "ทำซ้ำ");
  undoBtn.addEventListener("click", () => void undo());
  redoBtn.addEventListener("click", () => void redo());
  history.onChange = () => {
    undoBtn.disabled = !history.canUndo;
    redoBtn.disabled = !history.canRedo;
    undoBtn.title = history.nextUndo ? `เลิกทำ: ${history.nextUndo} (Ctrl+Z)` : "เลิกทำ (Ctrl+Z)";
    redoBtn.title = history.nextRedo ? `ทำซ้ำ: ${history.nextRedo} (Ctrl+Shift+Z)` : "ทำซ้ำ (Ctrl+Shift+Z)";
  };
  const props = h("div", { class: "props", "aria-live": "polite" });
  const el = h("div", { class: "plan-tools" },
    h("div", { class: "pal tools", role: "toolbar", "aria-label": "เครื่องมือวาดผัง" }, ...toolBtns),
    hint,
    h("div", { class: "row" }, undoBtn, redoBtn),
    props);

  const HINTS: Record<string, string> = {
    select: "คลิกห้อง/วัตถุเพื่อเลือก · ลากเพื่อย้าย · ห้องที่เลือกอยู่: ลากจุดมุมเพื่อปรับ, ดับเบิลคลิกขอบเพื่อเพิ่มมุม · ลากชื่อห้องเพื่อย้ายป้าย · Delete = ลบ",
    room: "คลิกทีละมุม · คลิกจุดแรกหรือกด Enter/ดับเบิลคลิกเพื่อปิดรูป · Shift = แนวตรง · Backspace = ลบมุมล่าสุด · Esc = ยกเลิก",
    segment: "คลิกจุดเริ่ม แล้วคลิกจุดปลาย · Shift = แนวตรง · Esc = ยกเลิก",
    rect: "คลิกมุมหนึ่ง แล้วคลิกมุมตรงข้าม · Esc = ยกเลิก",
    point: "คลิกตรงตำแหน่งที่ต้องการวาง",
  };

  function setTool(t: Tool): void {
    deps.view()?.setTool(t);
    for (const b of toolBtns) b.setAttribute("aria-pressed", String(b.dataset["tool"] === t));
    const g = t === "select" || t === "room" ? t : FIXTURE_KINDS[t]?.gesture ?? "select";
    hint.textContent = HINTS[g] ?? "";
  }

  // ---- actions
  async function run(fn: () => Promise<unknown>, done?: string): Promise<boolean> {
    try {
      await fn();
      if (done) deps.say(done);
      return true;
    } catch (e) {
      deps.say(err(e));
      return false;
    } finally {
      await deps.reload();
    }
  }

  async function undo(): Promise<void> {
    let label: string | null = null;
    if (await run(async () => { label = await history.undo(); }) && label) deps.say(`เลิกทำ: ${label}`);
  }
  async function redo(): Promise<void> {
    let label: string | null = null;
    if (await run(async () => { label = await history.redo(); }) && label) deps.say(`ทำซ้ำ: ${label}`);
  }

  function select(sel: Selection): void {
    deps.view()?.select(sel);
    renderProps(sel);
  }

  const handlers: PlanHandlers = {
    onPickAsset: (id) => deps.pickAsset(id),
    onSelect: (sel) => {
      if (sel?.type === "asset") deps.pickAsset(sel.id);
      renderProps(sel);
    },
    onMoveAsset: (id, x, y) => deps.moveAsset(id, x, y),
    onCreateRoom: (poly: Pt[]) => {
      const d = deps.detail();
      if (!d) return;
      let made: Room | null = null;
      void run(async () => {
        made = await cmd.createRoom({ floor_id: d.floor.id, name: `ห้องใหม่ ${d.rooms.length + 1}`, kind: "office",
          polygon: poly, color: ROOM_COLORS["office"] ?? null });
      }, "เพิ่มห้องแล้ว — ตั้งชื่อ/ประเภทได้ที่แผงด้านล่าง").then((ok) => {
        setTool("select");
        if (ok && made) select({ type: "room", id: (made as Room).id });
      });
    },
    onCreateFixture: (kind: string, box: Box) => {
      const d = deps.detail();
      const info = FIXTURE_KINDS[kind];
      if (!d || !info) return;
      const body: FixtureBody = {
        floor_id: d.floor.id, kind, ...box, z_m: info.z ?? 0,
        h_m: info.fullHeight ? d.floor.height_m : info.h,
        props: kind === "label" ? { text: "ป้ายข้อความ" } : {},
      };
      let made: Fixture | null = null;
      void run(async () => { made = await cmd.createFixture(body, `เพิ่ม${info.label}`); }, `เพิ่ม${info.label}แล้ว`)
        .then((ok) => {
          if (ok && made && (info.gesture === "point" || kind === "desk")) select({ type: "fixture", id: (made as Fixture).id });
        });
    },
    onUpdateRoom: (room, changes) => void run(() => cmd.updateRoom(room, changes)),
    onUpdateFixture: (fx, changes) => {
      const d = deps.detail();
      if (d && wallShy(fx) && overlapsWall({ ...fx, ...changes }, d.fixtures)) { deps.say(WALL_MSG); void deps.reload(); return; }
      void run(() => cmd.updateFixture(fx, changes, `ย้าย${fixtureLabel(fx)}`));
    },
  };

  // ---- properties panel
  function field(label: string, input: HTMLElement): HTMLElement {
    return h("label", { class: "fld" }, label, input);
  }

  function renderProps(sel: Selection): void {
    const d = deps.detail();
    if (!d) { props.replaceChildren(); return; }
    if (sel?.type === "room") {
      const r = d.rooms.find((x) => x.id === sel.id);
      if (r) { props.replaceChildren(...roomProps(r)); return; }
    }
    if (sel?.type === "fixture") {
      const f = d.fixtures.find((x) => x.id === sel.id);
      if (f) { props.replaceChildren(...fixtureProps(f)); return; }
    }
    props.replaceChildren(...imageProps(d));
  }

  function roomProps(r: Room): Node[] {
    const name = h("input", { value: r.name, maxlength: 128, id: "room-name" });
    const kind = h("select", { id: "room-kind" }, ...Object.entries(ROOM_KINDS).map(([k, v]) =>
      h("option", { value: k, selected: k === r.kind }, v)));
    const color = h("input", { type: "color", value: r.color ?? ROOM_COLORS[r.kind] ?? "#e5e7eb", id: "room-color" });
    name.addEventListener("change", () => {
      const v = name.value.trim();
      if (!v) { deps.say("กรุณาใส่ชื่อห้อง"); name.value = r.name; return; }
      void run(() => cmd.updateRoom(r, { name: v, label_th: v }), "บันทึกชื่อห้องแล้ว");
    });
    kind.addEventListener("change", () => void run(() => cmd.updateRoom(r, { kind: kind.value }), "บันทึกแล้ว"));
    color.addEventListener("change", () => void run(() => cmd.updateRoom(r, { color: color.value }), "บันทึกแล้ว"));
    const del = h("button", { class: "btn danger", id: "delete-shape" }, icon("trash"), "ลบห้อง");
    del.addEventListener("click", () => void remove({ type: "room", id: r.id }));
    // the name label is dragged on the plan; a placed one can go back to the automatic spot
    const placed = r.label_x_m !== null;
    const auto = placed ? h("button", { class: "btn", id: "room-label-auto" }, "กลับตำแหน่งอัตโนมัติ") : null;
    auto?.addEventListener("click", () =>
      void run(() => cmd.updateRoom(r, { label_x_m: null, label_y_m: null }), "ป้ายกลับตำแหน่งอัตโนมัติแล้ว"));
    return [
      h("b", { class: "ph" }, icon("pentagon"), "ห้อง"),
      h("div", { class: "grid3" }, field("ชื่อห้อง", name), field("ประเภท", kind), field("สี", color)),
      h("p", { class: "note" }, `${r.polygon.length} มุม · ลากจุดมุมเพื่อปรับรูป · ดับเบิลคลิกที่ขอบห้องเพื่อเพิ่มมุม`),
      h("p", { class: "note", id: "room-label-pos" },
        `ตำแหน่งป้าย: ${placed ? "วางเอง" : "อัตโนมัติ"} · ลากชื่อห้องบนผังเพื่อย้ายป้าย`),
      h("div", { class: "row" }, ...(auto ? [auto] : []), del),
    ];
  }

  function fixtureProps(f: Fixture): Node[] {
    const label = fixtureLabel(f);
    const model = typeof f.props["model"] === "string" ? byId(f.props["model"]) : undefined;
    const numIn = (id: string, v: number, step = "0.05") => h("input", { type: "number", id, value: String(v), step, min: "0" });
    const w = numIn("fx-w", f.w_m), dd = numIn("fx-d", f.d_m), hh = numIn("fx-h", f.h_m);
    const rot = h("input", { type: "number", id: "fx-rot", value: String(f.rotation_deg), step: "15" });
    const textKey = f.kind === "label" ? "text" : "label";
    const text = h("input", { id: "fx-text", value: fixtureText(f.kind, f.props), maxlength: 60,
      placeholder: f.kind === "label" ? "ข้อความบนป้าย" : "ชื่อ/คำอธิบาย (ไม่บังคับ)" });

    const save = (changes: Partial<Fixture>) => void run(() => cmd.updateFixture(f, changes, `แก้${label}`), "บันทึกแล้ว");
    for (const [input, key] of [[w, "w_m"], [dd, "d_m"], [hh, "h_m"]] as const) {
      input.addEventListener("change", () => {
        const v = num(input.value);
        if (!(v > 0 && v <= 100)) { deps.say("ขนาดต้องมากกว่า 0 และไม่เกิน 100 m"); input.value = String(f[key]); return; }
        save({ [key]: v });
      });
    }
    rot.addEventListener("change", () => {
      const v = num(rot.value);
      if (!Number.isFinite(v)) { rot.value = String(f.rotation_deg); return; }
      save({ rotation_deg: ((v % 360) + 360) % 360 });
    });
    text.addEventListener("change", () => save({ props: { ...f.props, [textKey]: text.value.trim() } }));
    const rotate = h("button", { class: "btn", id: "rotate-shape" }, icon("rotate"), "หมุน 90°");
    rotate.addEventListener("click", () => save({ rotation_deg: (f.rotation_deg + 90) % 360 }));
    const del = h("button", { class: "btn danger", id: "delete-shape" }, icon("trash"), `ลบ${label}`);
    del.addEventListener("click", () => void remove({ type: "fixture", id: f.id }));
    const dup = h("button", { class: "btn", id: "duplicate-shape", title: "ทำซ้ำ (Ctrl+D)" }, icon("copy"), "ทำซ้ำ");
    dup.addEventListener("click", () => void duplicate(f.id));
    const tint = typeof f.props["color"] === "string" ? f.props["color"] : model ? `#${model.color.toString(16).padStart(6, "0")}` : "";
    const color = h("input", { type: "color", id: "fx-color", value: tint || "#9aa3ad" });
    color.addEventListener("change", () => save({ props: { ...f.props, color: color.value } }));
    return [
      h("b", { class: "ph" }, icon(model ? "leaf" : FIXTURE_ICON[f.kind] ?? "square"), label),
      h("div", { class: "grid4" }, field(f.kind === "label" ? "กว้าง (m)" : "ยาว/กว้าง (m)", w), field("หนา/ลึก (m)", dd),
        field("สูง (m)", hh), field("หมุน (องศา)", rot)),
      model ? field("สี", color) : field(f.kind === "label" ? "ข้อความ" : "ป้ายกำกับ", text),
      h("div", { class: "row" }, rotate, dup, del),
    ];
  }

  function imageProps(d: FloorDetail): Node[] {
    const img = d.plan_image ?? null;
    const file = h("input", { type: "file", accept: "image/png,image/jpeg", id: "plan-file" });
    file.addEventListener("change", () => {
      const f = file.files?.[0];
      if (!f) return;
      void run(() => floorsApi.uploadPlanImage(d.floor.id, f), "อัปโหลดแบบแปลนแล้ว — ปรับตำแหน่ง/ขนาดให้ตรงกับผังได้ด้านล่าง")
        .then(() => renderProps(null));
    });
    const out: Node[] = [
      h("b", { class: "ph" }, icon("image"), "ภาพแบบแปลนพื้นหลัง"),
      field(img ? "เปลี่ยนภาพ (PNG/JPEG ไม่เกิน 15 MB)" : "อัปโหลดภาพ (PNG/JPEG ไม่เกิน 15 MB)", file),
    ];
    if (!img) return out;
    const patch = (b: Record<string, unknown>) =>
      void run(() => floorsApi.updatePlanImage(img.id, { version: img.version, ...b }), "บันทึกแล้ว").then(() => renderProps(null));
    const op = h("input", { type: "range", min: "0", max: "1", step: "0.05", value: String(img.opacity), id: "plan-opacity" });
    op.addEventListener("change", () => patch({ opacity: Number(op.value) }));
    const nx = h("input", { type: "number", step: "0.05", value: String(img.x_m), id: "plan-x" });
    const ny = h("input", { type: "number", step: "0.05", value: String(img.y_m), id: "plan-y" });
    const nw = h("input", { type: "number", step: "0.05", min: "0.1", value: String(img.width_m), id: "plan-w" });
    const ratio = img.depth_m / img.width_m;
    const apply = () => {
      const x = num(nx.value), y = num(ny.value), w = num(nw.value);
      if (![x, y, w].every(Number.isFinite) || !(w > 0)) { deps.say("ตัวเลขไม่ถูกต้อง"); return; }
      patch({ x_m: x, y_m: y, width_m: w, depth_m: Math.round(w * ratio * 1000) / 1000 });
    };
    for (const i of [nx, ny, nw]) i.addEventListener("change", apply);
    const hide = h("button", { class: "btn", id: "plan-hide" }, icon("eye-off"), "ซ่อนภาพ");
    hide.addEventListener("click", () => patch({ is_active: false }));
    out.push(
      h("div", { class: "grid4" }, field("ความทึบ", op), field("ซ้าย x (m)", nx), field("บน y (m)", ny), field("กว้าง (m)", nw)),
      h("p", { class: "note" }, `${img.filename} · ${img.width_px}×${img.height_px} px · ขนาดบนผัง ${img.width_m} × ${img.depth_m} m (รักษาสัดส่วน)`),
      h("div", { class: "row" }, hide),
    );
    return out;
  }

  async function remove(sel: NonNullable<Selection>): Promise<void> {
    const d = deps.detail();
    if (!d) return;
    if (sel.type === "room") {
      const r = d.rooms.find((x) => x.id === sel.id);
      if (r && await run(() => cmd.deleteRoom(r), `ลบห้อง ${r.name} แล้ว (กดเลิกทำได้)`)) select(null);
    } else if (sel.type === "fixture") {
      const f = d.fixtures.find((x) => x.id === sel.id);
      const label = f ? fixtureLabel(f) : "วัตถุ";
      if (f && await run(() => cmd.deleteFixture(f, `ลบ${label}`), `ลบ${label}แล้ว (กดเลิกทำได้)`)) select(null);
    }
  }

  const fixtureById = (id: string) => deps.detail()?.fixtures.find((x) => x.id === id);

  /** Put a catalog item down at plan point (x, y). False when it was refused (in a wall) or failed. */
  async function addDecor(e: DecorEntry, x: number, y: number): Promise<boolean> {
    const d = deps.detail();
    if (!d) return false;
    const body = decorBody(e, d.floor, x, y);
    if (!e.onWall && overlapsWall({ ...body, rotation_deg: 0 }, d.fixtures)) { deps.say(WALL_MSG); return false; }
    let made: Fixture | null = null;
    const ok = await run(async () => { made = await cmd.createFixture(body, `เพิ่ม${e.th}`); }, `วาง${e.th}แล้ว`);
    if (ok && made) select({ type: "fixture", id: (made as Fixture).id });
    return ok;
  }

  async function duplicate(id: string): Promise<string | null> {
    const d = deps.detail();
    const f = fixtureById(id);
    if (!d || !f) return null;
    let made: Fixture | null = null;
    const ok = await run(async () => { made = await cmd.createFixture(duplicateBody(f, d.floor), `ทำซ้ำ${fixtureLabel(f)}`); },
      `ทำซ้ำ${fixtureLabel(f)}แล้ว`);
    const id2 = ok && made ? (made as Fixture).id : null;
    if (id2) select({ type: "fixture", id: id2 });
    return id2;
  }

  async function rotate(id: string): Promise<void> {
    const f = fixtureById(id);
    if (f) await run(() => cmd.updateFixture(f, { rotation_deg: (f.rotation_deg + 90) % 360 }, `หมุน${fixtureLabel(f)}`));
  }

  // Keys run one after another, each on the selection as it is by then (Delete right after Ctrl+D removes the copy).
  const later = (fn: () => Promise<unknown>) => void history.serial(fn);
  const selected = () => deps.view()?.selection ?? null;

  /** Keys while the 2D editor is open. Returns true when handled. */
  function key(e: KeyboardEvent): boolean {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && (e.key === "z" || e.key === "Z")) { e.preventDefault(); later(() => (e.shiftKey ? redo() : undo())); return true; }
    if (mod && (e.key === "y" || e.key === "Y")) { e.preventDefault(); later(redo); return true; }
    const v = deps.view();
    if (v?.key(e)) { e.preventDefault(); if (e.key === "Escape") setTool(v.currentTool); return true; }
    const sel = v?.selection;
    if ((e.key === "Delete" || e.key === "Backspace") && sel && sel.type !== "asset") {
      e.preventDefault();
      later(async () => { const s = selected(); if (s && s.type !== "asset") await remove(s); });
      return true;
    }
    const fixtureSel = async (fn: (id: string) => Promise<unknown>) => { const s = selected(); if (s?.type === "fixture") await fn(s.id); };
    if (!mod && (e.key === "r" || e.key === "R") && sel?.type === "fixture") { e.preventDefault(); later(() => fixtureSel(rotate)); return true; }
    if (mod && (e.key === "d" || e.key === "D") && sel?.type === "fixture") { e.preventDefault(); later(() => fixtureSel(duplicate)); return true; }
    return false;
  }

  return {
    el,
    handlers,
    key,
    setTool,
    addDecor,
    duplicate,
    rotate,
    removeFixture: (id: string) => remove({ type: "fixture", id }),
    undo,
    redo,
    /** call after every reload */
    refresh(d: FloorDetail): void {
      cmd.sync(d);
      renderProps(deps.view()?.selection ?? null);
    },
    /** a different floor: old steps don't apply */
    reset(): void { history.clear(); },
    history,
  };
}
