/** Desk and wall gear: PABX, face scanner, door access, PC, laptop, monitor, printer, IP phone, TV. */
import { Builder, C, type Model, SCREEN } from "./kit";
import type { Size } from "./network";

const X90: [number, number, number] = [Math.PI / 2, 0, 0];

export function pabx([w, h, d]: Size, accent: string): Model {
  const b = new Builder();
  b.rbox(w, h, d * 0.88, 0.01, [0, 0, -d * 0.06], C.offwhite);
  b.rbox(w * 0.94, h * 0.9, d * 0.12, 0.006, [0, 0, d / 2 - d * 0.06], C.white);
  const f = d / 2 + 0.0006;
  b.grid(8, 1, [w * 0.075, h * 0.48, 0.0012], [w * 0.035, 0], [0, -h * 0.08, f], C.panel);
  b.box(w * 0.26, h * 0.05, 0.001, [-w * 0.27, h * 0.33, f], accent, "detail");
  b.grid(5, 1, [0.006, 0.004, 0.001], [0.006, 0], [w * 0.2, h * 0.33, f], C.green);
  b.box(0.008, 0.005, 0.0015, [w * 0.4, h * 0.33, f], C.green, "led");
  return b.build();
}

export function faceScanner([w, h, d]: Size): Model {
  const b = new Builder();
  b.box(w * 0.6, h * 0.55, d * 0.25, [0, 0, -d / 2 + d * 0.125], C.chassis); // wall plate
  b.rbox(w, h, d * 0.75, Math.min(w, d) * 0.15, [0, 0, d / 2 - d * 0.375 - d * 0.05], C.panel);
  const f = d / 2 - d * 0.05 + 0.0006;
  b.box(w * 0.8, h * 0.52, 0.001, [0, h * 0.04, f], C.screenLit);
  b.cyl(Math.min(0.006, w * 0.07), Math.min(0.006, w * 0.07), 0.002, [0, h * 0.4, f], C.lens, "detail", X90, 12);
  b.box(w * 0.45, 0.003, 0.0012, [0, -h * 0.38, f], C.green, "led");
  return b.build();
}

export function doorAccess([w, h, d]: Size): Model {
  const b = new Builder();
  b.rbox(w, h, d, Math.min(w, d) * 0.15, [0, 0, 0], C.chassis);
  const f = d / 2 + 0.0006;
  b.box(w * 0.7, h * 0.22, 0.001, [0, h * 0.27, f], C.panel, "detail"); // card zone
  b.grid(3, 4, [w * 0.2, h * 0.075, 0.0015], [w * 0.06, h * 0.03], [0, -h * 0.14, f], C.offwhite);
  b.box(0.005, 0.004, 0.0012, [w * 0.3, h * 0.42, f], C.green, "led");
  return b.build();
}

export function pc([w, h, d]: Size): Model {
  const b = new Builder();
  const foot = Math.min(0.01, h * 0.03);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    b.rbox(Math.min(0.024, w * 0.14), foot, 0.05, 0.003, [sx * (w / 2 - 0.024), -h / 2 + foot / 2, sz * (d / 2 - 0.05)], C.rubber);
  }
  const bh = h - foot, cy = foot / 2;
  // shell in satin graphite; the front is a separate ink fascia with a fine mesh and a status light bar
  b.rbox(w, bh, d - 0.006, 0.01, [0, cy, -0.003], C.graphite);
  const fz = d / 2;
  b.rbox(w * 0.96, bh * 0.98, 0.008, 0.004, [0, cy, fz - 0.004], [0x22272e, C.ink]);
  const f = fz + 0.0006;
  b.grid(7, 16, [w * 0.075, bh * 0.026, 0.001], [w * 0.045, bh * 0.018], [w * 0.03, cy - bh * 0.1, f], 0x07080a); // mesh
  b.cyl(0.009, 0.009, 0.003, [w * 0.03, cy + bh * 0.4, f], C.alu, "detail", X90, 24); // power button
  b.torus(0.011, 0.0012, [w * 0.03, cy + bh * 0.4, f - 0.0004], C.aluDark, "detail");
  b.grid(2, 1, [0.011, 0.004, 0.001], [0.006, 0], [w * 0.03, cy + bh * 0.33, f], C.port); // USB-C
  b.box(0.003, bh * 0.82, 0.0015, [-w * 0.43, cy, f], C.green, "led"); // light bar = status
  // tempered-glass side (+x) showing the build inside: board, graphics card, cooler, memory
  const sx = w / 2 + 0.0004, iy = cy + bh * 0.04, iz = -d * 0.03;
  b.box(0.0008, bh * 0.8, d * 0.82, [sx - 0.0008, iy, iz], C.ink, "detail");
  b.box(0.0012, bh * 0.56, d * 0.5, [sx - 0.0002, iy + bh * 0.08, iz - d * 0.08], C.slate, "detail"); // board
  b.box(0.0016, bh * 0.1, d * 0.62, [sx, iy - bh * 0.16, iz + d * 0.02], C.graphite, "detail"); // graphics card
  b.box(0.0018, bh * 0.012, d * 0.6, [sx + 0.0002, iy - bh * 0.115, iz + d * 0.02], C.alu, "detail");
  b.torus(Math.min(w, d) * 0.12, 0.003, [sx + 0.0004, iy + bh * 0.16, iz - d * 0.1], C.alu, "detail", [0, Math.PI / 2, 0]); // cooler
  b.cyl(Math.min(w, d) * 0.08, Math.min(w, d) * 0.08, 0.0012, [sx, iy + bh * 0.16, iz - d * 0.1], C.ink, "detail", [0, 0, Math.PI / 2], 20);
  b.grid(1, 2, [0.0014, bh * 0.2, 0.006], [0, 0], [sx, iy + bh * 0.16, iz + d * 0.06], C.blueLed, "detail"); // memory
  b.box(0.002, bh * 0.8, d * 0.82, [sx + 0.0008, iy, iz], C.glass, "glass");
  return b.build();
}

export function laptop([w, h, d]: Size): Model {
  const b = new Builder();
  const tilt = (12 * Math.PI) / 180;
  const lidL = d * 0.95;
  const lidT = Math.max(0.004, h * 0.3);
  const back = lidL * Math.sin(tilt);
  const baseD = d - back;
  const baseZ = d / 2 - baseD / 2;
  b.rbox(w, h, baseD, 0.005, [0, 0, baseZ], [C.alu, C.aluDark]); // brushed aluminium
  // keyboard well + keys, glass trackpad
  b.box(w * 0.86, 0.0008, baseD * 0.44, [0, h / 2 + 0.0002, baseZ - baseD * 0.14], C.ink, "detail");
  const cols = 13, rows = 5, kw = (w * 0.82) / cols, kd = (baseD * 0.4) / rows;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    b.box(kw * 0.84, 0.001, kd * 0.8, [-w * 0.41 + kw / 2 + c * kw, h / 2 + 0.0008, baseZ - baseD * 0.34 + kd / 2 + r * kd], 0x1b1e23, "detail");
  }
  b.rbox(w * 0.34, 0.0008, baseD * 0.26, 0.002, [0, h / 2 + 0.0003, baseZ + baseD * 0.3], 0xa6adb5, "detail");
  // lid, hinged at the back edge of the base and leaning back
  const hingeZ = -d / 2 + back;
  const up = [Math.cos(tilt), -Math.sin(tilt)] as const;
  const nrm = [Math.sin(tilt), Math.cos(tilt)] as const;
  const cy = h / 2 + up[0] * lidL / 2, cz = hingeZ + up[1] * lidL / 2;
  b.rbox(w, lidL, lidT, 0.004, [0, cy, cz], C.alu, "body", [-tilt, 0, 0]);
  const at = (lift: number) => [cy + nrm[0] * (lidT / 2 + lift), cz + nrm[1] * (lidT / 2 + lift)] as const;
  const [by, bz] = at(0.0003);
  b.box(w * 0.97, lidL * 0.95, 0.0008, [0, by, bz], C.ink, "body", [-tilt, 0, 0]); // thin black bezel
  const [sy, sz] = at(0.0008);
  b.box(w * 0.92, lidL * 0.86, 0.0008, [0, sy + up[0] * lidL * 0.02, sz + up[1] * lidL * 0.02], SCREEN, "body", [-tilt, 0, 0]);
  return b.build();
}

export function monitor([w, h, d]: Size): Model {
  const b = new Builder();
  const panelH = h * 0.64;
  const panelY = h / 2 - panelH / 2;
  const panelZ = -d * 0.08;
  // aluminium foot and a slim column, the panel floats in front of it
  b.rbox(w * 0.42, 0.01, d, 0.005, [0, -h / 2 + 0.005, 0], [C.alu, C.aluDark]);
  b.rbox(0.05, h - panelH * 0.55, 0.014, 0.005, [0, -h / 2 + (h - panelH * 0.55) / 2, panelZ - 0.032], C.alu);
  b.rbox(w * 0.34, panelH * 0.42, 0.026, 0.01, [0, panelY, panelZ - 0.02], C.graphite); // back housing
  b.rbox(w, panelH, 0.012, 0.003, [0, panelY, panelZ], C.ink);
  const f = panelZ + 0.0062;
  b.box(w * 0.985, panelH * 0.95, 0.0008, [0, panelY + panelH * 0.01, f], SCREEN);
  // a hint of a desktop: a task bar and two windows, faint
  b.box(w * 0.985, panelH * 0.05, 0.0006, [0, panelY - panelH * 0.43, f + 0.0006], 0x0d2236, "detail");
  b.box(w * 0.4, panelH * 0.45, 0.0006, [-w * 0.2, panelY + panelH * 0.1, f + 0.0006], [0x5d97c7, 0x356b9a], "detail");
  b.box(w * 0.3, panelH * 0.35, 0.0006, [w * 0.24, panelY + panelH * 0.18, f + 0.0006], [0x4a86b8, 0x2b5e8c], "detail");
  b.box(0.012, 0.0015, 0.001, [0, panelY - panelH * 0.49, f + 0.0004], C.alu, "detail");
  return b.build();
}

export function printer([w, h, d]: Size, accent: string): Model {
  const b = new Builder();
  const bodyH = h * 0.78;
  const y0 = -h / 2;
  // pearl-white body with a dark band, paper cassette below, scanner lid on top
  b.rbox(w, bodyH, d, 0.016, [0, y0 + bodyH / 2, 0], C.pearl);
  b.box(w * 0.9, 0.016, 0.002, [0, y0 + bodyH * 0.62, d / 2 + 0.0006], [C.slate, C.ink]); // accent band on the front
  b.rbox(w * 0.96, bodyH * 0.3, 0.01, 0.004, [0, y0 + bodyH * 0.17, d / 2 + 0.002], C.mist); // cassette
  b.box(w * 0.26, 0.008, 0.003, [0, y0 + bodyH * 0.25, d / 2 + 0.0075], C.slate, "detail"); // handle recess
  b.box(w * 0.7, 0.006, 0.002, [0, y0 + bodyH * 0.5, d / 2 + 0.0006], C.ink, "detail"); // paper out slot
  b.rbox(w * 0.98, h - bodyH, d * 0.84, 0.01, [0, h / 2 - (h - bodyH) / 2, -d * 0.08], C.mist); // scanner lid
  // tilted touch panel, front right
  const tilt = (28 * Math.PI) / 180;
  const px = w * 0.27, py = y0 + bodyH + 0.006, pz = d / 2 - 0.035;
  b.rbox(w * 0.36, 0.012, 0.06, 0.004, [px, py, pz], C.ink, "body", [tilt, 0, 0]);
  // a +tilt turn about x leans the panel's top face towards the front: its normal is (0, cos, sin)
  b.box(w * 0.3, 0.0012, 0.046, [px, py + Math.cos(tilt) * 0.0065, pz + Math.sin(tilt) * 0.0065], SCREEN, "body", [tilt, 0, 0]);
  b.box(0.006, 0.0012, 0.006, [px + w * 0.16, py + Math.cos(tilt) * 0.0068 - Math.sin(tilt) * 0.022, pz + Math.sin(tilt) * 0.0068 + Math.cos(tilt) * 0.022],
    C.green, "led", [tilt, 0, 0]);
  b.box(w * 0.12, 0.004, 0.001, [-w * 0.33, y0 + bodyH * 0.78, d / 2 + 0.0006], accent, "detail");
  return b.build();
}

export function ipPhone([w, h, d]: Size): Model {
  const b = new Builder();
  const lip = Math.min(0.025, h * 0.3);
  b.prism([[d / 2, -h / 2], [d / 2, -h / 2 + lip], [-d / 2, h / 2], [-d / 2, -h / 2]], w, C.chassis);
  const len = Math.hypot(d, h - lip);
  const a = Math.atan2(h - lip, d);
  const n = [Math.cos(a), Math.sin(a)] as const; // slope normal (y, z)
  const at = (t: number, lift: number): [number, number] =>
    [-h / 2 + lip + t * (h - lip) + n[0] * lift, d / 2 - t * d + n[1] * lift];
  const handsetT = 0.022;
  const [hy, hz] = at(0.38, handsetT / 2 + 0.0005);
  b.rbox(w * 0.3, handsetT, len * 0.55, 0.008, [-w / 2 + w * 0.17, hy, hz], C.panel, "body", [a, 0, 0]);
  const [sy, sz] = at(0.66, 0.0008);
  b.box(w * 0.42, 0.0012, len * 0.22, [w * 0.16, sy, sz], C.screenLit, "detail", [a, 0, 0]);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) {
    const [ky, kz] = at(0.14 + r * 0.075, 0.0012);
    b.box(w * 0.08, 0.0018, len * 0.045, [w * 0.04 + c * w * 0.11, ky, kz], C.offwhite, "detail", [a, 0, 0]);
  }
  const [ly, lz] = at(0.86, 0.001);
  b.box(0.006, 0.0015, 0.006, [w * 0.38, ly, lz], C.green, "led", [a, 0, 0]);
  return b.build();
}

export function tvDisplay([w, h, d]: Size): Model {
  const b = new Builder();
  b.box(w * 0.3, h * 0.3, d * 0.5, [0, 0, -d / 4], C.steel); // wall bracket
  b.rbox(w, h, d * 0.5, 0.006, [0, 0, d / 4], C.ink);
  b.box(w * 0.988, h * 0.975, 0.0008, [0, 0.001, d / 2 + 0.0004], SCREEN);
  b.box(w * 0.06, 0.003, 0.001, [0, -h * 0.493, d / 2 + 0.0005], C.alu, "detail");
  return b.build();
}
