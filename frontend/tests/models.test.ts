import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { TYPE_ICON } from "../src/lib/icons";
import { STATUS_COLORS, buildModel, setDetail, setStatus } from "../src/scene/models";

/** w, d, h as stored in asset_types (backend migration 0003) → three.js [w, h, d] */
const SIZES: Record<string, [number, number, number]> = {
  rack: [.6, .6, .6], mini_rack: [.5, .62, .5], server: [.44, .09, .7], switch: [.44, .044, .25],
  router: [.3, .044, .2], firewall: [.44, .044, .3], storage: [.44, .09, .5], ups: [.44, .09, .5],
  fiber: [.44, .09, .25], access_point: [.2, .05, .2], cctv: [.12, .12, .2], nvr: [.38, .05, .3],
  pabx: [.4, .3, .12], face_scanner: [.1, .18, .05], door_access: [.08, .14, .04], pc: [.18, .38, .4],
  laptop: [.33, .02, .23], monitor: [.55, .4, .2], printer: [.45, .3, .4], ip_phone: [.2, .1, .2],
  tv_display: [1.2, .7, .08], other: [.3, .3, .3],
  // SPEC §16.20 register types — a rounded box until each gets its own model
  gpu: [.27, .04, .11], storage_external: [.12, .02, .08], mouse: [.07, .04, .11], keyboard: [.44, .03, .14],
  remote: [.05, .02, .15], optical_drive: [.14, .02, .14], microphone: [.12, .04, .12], webcam: [.09, .05, .05],
  tablet: [.25, .01, .17], smartphone: [.08, .01, .16], router_4g: [.2, .04, .15], drone: [.35, .12, .35],
  // SPEC §18.4 server room systems (backend migration 0022)
  aircon: [.9, .3, .2], cdu: [.7, 1.8, .7], dehumidifier: [.37, .6, .3], electrical_panel: [.6, .9, .14],
  fire_suppression: [.26, .7, .26],
  // SPEC §18.35 (backend migration 0025)
  env_sensor: [.08, .08, .03],
};
/** second looks of a type (lib/device-model.ts): client tower UPS, floor-standing copier */
const VARIANTS: Record<string, [number, number, number]> = { ups_tower: [.15, .23, .38], mfp: [.6, 1.14, .66] };
/** the open laptop lid is allowed to rise above its (closed) type height */
const TALLER = new Set(["laptop"]);
const MONITORED = ["ups_tower", "mfp", "server", "switch", "router", "firewall", "storage", "ups", "access_point", "cctv", "nvr", "pabx", "pc", "printer", "ip_phone", "face_scanner"];

const box = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o);
const meshes = (o: THREE.Object3D) => {
  const out: THREE.Mesh[] = [];
  o.traverse((x) => { if ((x as THREE.Mesh).isMesh) out.push(x as THREE.Mesh); });
  return out;
};

describe("model builders", () => {
  it("cover every asset type", () => {
    expect(Object.keys(SIZES).sort()).toEqual(Object.keys(TYPE_ICON).sort());
  });

  for (const [code, size] of Object.entries({ ...SIZES, ...VARIANTS })) {
    it(`${code}: fits its type box, centred, front facing +z`, () => {
      const m = buildModel(code, size, "#38bdf8");
      const b = box(m.group);
      const [w, h, d] = size;
      const tol = Math.max(0.004, Math.min(w, h, d) * 0.05);
      expect(b.min.x).toBeCloseTo(-w / 2, 2);
      expect(b.max.x).toBeCloseTo(w / 2, 2);
      expect(b.min.z).toBeGreaterThanOrEqual(-d / 2 - tol);
      expect(b.max.z).toBeLessThanOrEqual(d / 2 + tol);
      expect(b.max.z - b.min.z).toBeGreaterThan(d * 0.8);
      expect(b.min.y).toBeCloseTo(-h / 2, 2);
      if (TALLER.has(code)) expect(b.max.y).toBeGreaterThan(h / 2);
      else expect(b.max.y).toBeCloseTo(h / 2, 2);
    });

    it(`${code}: a handful of merged meshes with vertex colours`, () => {
      const m = buildModel(code, size, "#38bdf8");
      const all = meshes(m.group);
      expect(all.length).toBeGreaterThan(0);
      expect(all.length).toBeLessThanOrEqual(4);
      expect(m.body.geometry.getAttribute("color")).toBeDefined();
      expect(m.pick.userData).toBeDefined();
    });
  }

  it("monitorable devices carry a status LED; racks carry glass and pick by their shell", () => {
    for (const code of MONITORED) expect(buildModel(code, ({ ...SIZES, ...VARIANTS })[code]!, "#fff").led, code).not.toBeNull();
    const rack = buildModel("rack", SIZES["rack"]!, "#fff");
    expect(rack.glass).not.toBeNull();
    expect(rack.pick).toBe(rack.glass);
  });

  it("server room systems are drawn as themselves, not the fallback box (SPEC §18.4)", () => {
    const verts = (code: string, size: [number, number, number]) =>
      meshes(buildModel(code, size, "#fff").group).reduce((n, m) => n + m.geometry.getAttribute("position").count, 0);
    for (const code of ["aircon", "cdu", "dehumidifier", "electrical_panel", "fire_suppression", "env_sensor"]) {
      expect(verts(code, SIZES[code]!), code).not.toBe(verts("toaster", SIZES[code]!));
    }
  });

  it("falls back to a rounded box for unknown types", () => {
    const m = buildModel("toaster", [0.3, 0.2, 0.3], "#fff");
    const b = box(m.group);
    expect(b.max.x - b.min.x).toBeCloseTo(0.3, 2);
    expect(b.max.y - b.min.y).toBeCloseTo(0.2, 2);
  });

  it("shares glass and detail materials across instances; body materials are per device (for highlight)", () => {
    const a = buildModel("rack", SIZES["rack"]!, "#fff");
    const b = buildModel("rack", SIZES["rack"]!, "#fff");
    expect(a.glass?.material).toBe(b.glass?.material);
    const s1 = buildModel("switch", SIZES["switch"]!, "#fff");
    const s2 = buildModel("switch", SIZES["switch"]!, "#fff");
    expect(s1.detail?.material).toBe(s2.detail?.material);
    expect(s1.body.material).not.toBe(s2.body.material);
  });

  it("hides small detail when far away (LOD)", () => {
    const m = buildModel("switch", SIZES["switch"]!, "#fff");
    expect(m.detail?.visible).toBe(true);
    setDetail(m, false);
    expect(m.detail?.visible).toBe(false);
  });

  it("colours the LED by status", () => {
    const m = buildModel("switch", SIZES["switch"]!, "#fff");
    const mat = m.led?.material as THREE.MeshBasicMaterial;
    for (const s of ["ok", "warn", "down", "nodata", "maint"] as const) {
      setStatus(m, s);
      expect(mat.color.getHex()).toBe(new THREE.Color(STATUS_COLORS[s]).getHex());
    }
  });
});

describe("fixture builders", () => {
  it("a desk has a top at its height and legs; a long counter gets a solid base instead", async () => {
    const { buildFixture } = await import("../src/scene/models/fixtures");
    const desk = buildFixture("desk", [1.4, 0.75, 0.7], 0xc79a5b)!;
    const b = box(desk);
    expect(b.max.y).toBeCloseTo(0.375, 3);
    expect(b.min.y).toBeCloseTo(-0.375, 3);
    expect(b.max.x - b.min.x).toBeCloseTo(1.4, 3);
    expect(meshes(desk).length).toBe(1);
    const counter = buildFixture("desk", [9.7, 0.75, 2.13], 0xc79a5b)!;
    expect(box(counter).max.x - box(counter).min.x).toBeCloseTo(9.7, 3);
  });

  it("cabinets and walls keep their exact box; unknown kinds give null", async () => {
    const { buildFixture } = await import("../src/scene/models/fixtures");
    for (const kind of ["cabinet", "wall", "partition", "column", "door"]) {
      const g = buildFixture(kind, [1, 2, 0.5], 0x888888)!;
      const b = box(g);
      expect(b.max.x - b.min.x, kind).toBeCloseTo(1, 3);
      expect(b.max.y - b.min.y, kind).toBeCloseTo(2, 3);
      expect(b.max.z - b.min.z, kind).toBeCloseTo(0.5, 1); // handles may stand proud
    }
    expect(buildFixture("label", [1, 1, 1], 0)).toBeNull();
  });
});
