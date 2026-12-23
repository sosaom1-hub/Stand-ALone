/**
 * Server room systems: wall air conditioner (FCU), condensing unit, dehumidifier, main
 * distribution board and NOVEC 1230 gas suppression. Looks follow `front()`
 * (white cooling units with louvres, a grey board of breaker rows, a red NOVEC cylinder), built with the
 * shared kit so they batch and light like every other device. Front faces +z.
 */
import { Builder, C, type Model } from "./kit";
import type { Size } from "./network";

const X90: [number, number, number] = [Math.PI / 2, 0, 0];
const NOVEC_RED = 0xdc2626;

/** wall-mounted split A/C: white case, intake grille on top, louvre flap at the bottom, a small display */
export function aircon([w, h, d]: Size): Model {
  const b = new Builder();
  b.rbox(w, h, d * 0.9, Math.min(0.03, h * 0.12), [0, 0, -d * 0.05], C.pearl);
  const f = d * 0.4 + 0.0008;
  b.grid(1, 4, [w * 0.86, 0.003, 0.0015], [0, h * 0.06], [0, h * 0.02, f], C.mist, "detail");
  b.grid(24, 1, [w * 0.022, 0.003, d * 0.5], [w * 0.016, 0], [0, h / 2 - 0.0015, -d * 0.05], C.mist, "detail");
  b.box(w * 0.92, h * 0.09, d * 0.14, [0, -h / 2 + h * 0.07, d / 2 - d * 0.07], C.mist); // the louvre flap
  b.box(Math.min(0.05, w * 0.1), 0.012, 0.0015, [w * 0.34, h * 0.22, f], C.screen, "detail");
  b.box(0.006, 0.006, 0.0015, [w * 0.4, h * 0.22, f], C.blueLed, "led");
  return b.build();
}

/** condensing unit: a tall cabinet with two guarded fans on its face ("CDU 1-2") */
export function cdu([w, h, d]: Size): Model {
  const b = new Builder();
  b.box(w, h * 0.97, d, [0, h * 0.015, 0], C.mist);
  b.box(w, h * 0.03, d * 0.9, [0, -h / 2 + h * 0.015, 0], C.slate); // base rails
  const f = d / 2 + 0.002;
  const r = Math.min(w, h / 2) * 0.36;
  for (const y of [h * 0.23, -h * 0.2]) {
    b.cyl(r, r, 0.004, [0, y, d / 2 - 0.001], C.ink, "body", X90, 32); // dark fan opening
    b.torus(r, 0.01, [0, y, f], C.alu, "detail");
    b.grid(1, 7, [r * 1.9, 0.004, 0.004], [0, r * 0.24], [0, y, f], C.alu, "detail");
    b.cyl(r * 0.18, r * 0.18, 0.01, [0, y, f], C.graphite, "detail", X90);
  }
  b.box(w * 0.3, 0.02, 0.0015, [-w * 0.28, h / 2 - 0.05, d / 2 + 0.0008], C.white, "detail"); // name plate
  return b.build();
}

/** room dehumidifier: white box, top grille, a display, the water tank's seam low on the front */
export function dehumidifier([w, h, d]: Size): Model {
  const b = new Builder();
  b.rbox(w, h, d, Math.min(0.03, w * 0.1), [0, 0, 0], C.white);
  const f = d / 2 + 0.0008;
  b.grid(8, 4, [w * 0.07, 0.006, 0.0015], [w * 0.045, h * 0.02], [0, h * 0.34, f], C.slate, "detail");
  b.box(w * 0.42, h * 0.07, 0.0015, [0, h * 0.14, f], C.screen, "detail");
  b.box(0.008, 0.008, 0.0015, [w * 0.3, h * 0.14, f], C.green, "led");
  b.box(w * 0.9, 0.004, 0.0015, [0, -h * 0.18, f], C.mist, "detail");
  b.box(w * 0.3, 0.012, 0.004, [0, -h * 0.26, f], C.mist, "detail"); // tank handle
  return b.build();
}

/** main distribution board: grey steel box, a door with rows of breakers, a handle and a warning label */
export function electricalPanel([w, h, d]: Size): Model {
  const b = new Builder();
  b.box(w, h, d * 0.85, [0, 0, -d * 0.075], C.alu);
  b.box(w * 0.96, h * 0.96, d * 0.15, [0, 0, d / 2 - d * 0.075], C.mist);
  const f = d / 2 + 0.001;
  b.grid(10, 6, [w * 0.06, h * 0.055, 0.003], [w * 0.026, h * 0.075], [0, -h * 0.02, f], C.ink, "detail");
  b.box(0.014, h * 0.12, 0.005, [w * 0.42, 0, f + 0.0025], C.graphite, "detail"); // handle
  b.box(w * 0.22, h * 0.06, 0.0015, [-w * 0.3, h * 0.42, f], C.amber, "detail");
  return b.build();
}

/** NOVEC 1230 cylinder: red tank, neck, valve head with a gauge, white label */
export function fireSuppression([w, h, d]: Size): Model {
  const b = new Builder();
  const r = Math.min(w, d) / 2;
  const tank = h * 0.78;
  b.cyl(r, r, tank, [0, -h / 2 + tank / 2, 0], NOVEC_RED, "body", undefined, 24);
  b.cyl(r * 0.35, r * 0.95, h * 0.1, [0, -h / 2 + tank + h * 0.05, 0], NOVEC_RED);
  b.cyl(r * 0.28, r * 0.28, h * 0.12, [0, h / 2 - h * 0.06, 0], C.metal);
  b.cyl(r * 0.22, r * 0.22, 0.01, [r * 0.3, h / 2 - h * 0.06, r * 0.3], C.white, "detail", X90, 16); // gauge
  b.box(r, h * 0.16, 0.002, [0, -h * 0.02, r + 0.001], C.white, "detail");
  b.box(r * 0.7, h * 0.02, 0.0025, [0, -h * 0.02, r + 0.0015], NOVEC_RED, "detail");
  return b.build();
}

/** A wall temperature/humidity sensor (smart-home style): white square, small screen, one led. */
export function envSensor([w, h, d]: Size): Model {
  const b = new Builder();
  b.rbox(w, h, d, Math.min(0.012, w * 0.2), [0, 0, 0], C.white);
  const f = d / 2 + 0.0008;
  b.box(w * 0.7, h * 0.45, 0.0015, [0, h * 0.1, f], C.screen, "detail");
  b.box(0.005, 0.005, 0.0015, [w * 0.3, -h * 0.32, f], C.green, "led");
  return b.build();
}
