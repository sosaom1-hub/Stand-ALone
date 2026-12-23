/**
 * Register types that used to be plain boxes: graphics card, portable drive, mouse, keyboard,
 * remote, slim optical drive, conference speakerphone, webcam, tablet, phone, 4G router, drone and "other".
 * Same rules as every model: centred, inside the type box, front facing +z; flat things lie screen-up.
 */
import * as THREE from "three";
import { Builder, C, type Model } from "./kit";
import type { Size } from "./network";

const X90: [number, number, number] = [Math.PI / 2, 0, 0];
const Z90: [number, number, number] = [0, 0, Math.PI / 2];
/** a screen seen from above (lying flat): a little lighter towards the far edge */
const FLAT_SCREEN = 0x1f4f80;

/** a grid of small boxes lying on a top face: columns along x, rows along z (front row last) */
function topGrid(b: Builder, cols: number, rows: number, cell: [w: number, h: number, d: number], gap: [x: number, z: number],
  center: [number, number, number], color: number, bucket: "detail" | "body" = "detail"): void {
  const [cw, ch, cd] = cell;
  const tw = cols * cw + (cols - 1) * gap[0], td = rows * cd + (rows - 1) * gap[1];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    b.box(cw, ch, cd, [center[0] - tw / 2 + cw / 2 + c * (cw + gap[0]), center[1], center[2] - td / 2 + cd / 2 + r * (cd + gap[1])], color, bucket);
  }
}

/** upper half of an ellipsoid with radii (rx, ry, rz), its flat side at y = 0 */
function halfEgg(b: Builder, rx: number, ry: number, rz: number, pos: [number, number, number], color: number): void {
  const g = new THREE.SphereGeometry(1, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2);
  g.scale(rx, ry, rz);
  b.add(g, pos, color);
}

export function gpu([w, h, d]: Size, accent: string): Model {
  const b = new Builder();
  const pcbH = h * 0.14, y0 = -h / 2;
  b.box(w * 0.97, pcbH, d * 0.96, [w * 0.015, y0 + pcbH / 2, 0], C.ink); // board
  b.box(w * 0.2, pcbH * 0.6, 0.004, [w * 0.05, y0 + pcbH * 0.3, -d / 2 + 0.002], 0xc9a227, "detail"); // gold fingers
  // shroud with two fans facing up, a satin accent line and a lit edge in the type colour
  const shH = h - pcbH;
  b.rbox(w * 0.95, shH, d, 0.006, [w * 0.025, y0 + pcbH + shH / 2, 0], [C.graphite, C.ink]);
  const top = h / 2;
  const r = Math.min(d * 0.42, w * 0.2);
  for (const fx of [-0.18, 0.24]) {
    b.cyl(r, r, 0.002, [w * fx, top - 0.0008, 0], 0x0b0d10, "body", undefined, 28);
    b.torus(r, 0.0022, [w * fx, top - 0.0022, 0], C.aluDark, "detail", X90);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      b.box(r * 0.85, 0.0012, r * 0.22, [w * fx + Math.cos(a) * r * 0.45, top - 0.0012, Math.sin(a) * r * 0.45], C.slate, "detail", [0, -a, 0.25]);
    }
    b.cyl(r * 0.28, r * 0.28, 0.003, [w * fx, top - 0.0005, 0], C.alu, "detail", undefined, 20);
  }
  b.box(w * 0.9, 0.003, 0.0015, [w * 0.025, top - shH * 0.35, d / 2], accent, "led");
  // I/O bracket at the end: brushed plate with display outputs
  b.box(0.003, h, d, [-w / 2 + 0.0015, 0, 0], C.alu);
  b.grid(1, 3, [0.001, h * 0.18, d * 0.18], [0, h * 0.06], [-w / 2 - 0.0002, 0, -d * 0.1], C.port);
  return b.build();
}

export function portableDrive([w, h, d]: Size): Model {
  const b = new Builder();
  b.rbox(w, h, d, Math.min(h * 0.45, 0.008), [0, 0, 0], [C.slate, C.graphite]);
  b.rbox(w * 0.9, 0.0015, d * 0.86, 0.004, [0, h / 2 - 0.0006, 0], C.aluDark); // brushed top inlay
  b.box(0.008, 0.003, 0.0012, [0, 0, d / 2 + 0.0004], C.port, "detail"); // USB-C
  b.box(0.004, 0.0015, 0.0012, [w * 0.35, 0, d / 2 + 0.0004], C.blueLed, "led");
  return b.build();
}

export function mouse([w, h, d]: Size): Model {
  const b = new Builder();
  const base = Math.min(0.006, h * 0.15);
  const skirt = new THREE.CylinderGeometry(1, 1, base, 36);
  skirt.scale(w / 2, 1, d / 2);
  b.add(skirt, [0, -h / 2 + base / 2, 0], C.ink); // oval skirt under the shell
  halfEgg(b, w / 2, h - base, d / 2, [0, -h / 2 + base, 0], C.graphite);
  // button split and scroll wheel on the front half of the shell
  const zOf = (z: number) => -h / 2 + base + (h - base) * Math.sqrt(Math.max(0, 1 - (z / (d / 2)) ** 2));
  b.box(0.0012, 0.002, d * 0.28, [0, zOf(d * 0.2) - 0.0004, d * 0.22], 0x0b0d10, "detail");
  b.cyl(0.0055, 0.0055, 0.004, [0, zOf(d * 0.16) - 0.0015, d * 0.16], C.alu, "detail", Z90, 18);
  return b.build();
}

export function keyboard([w, h, d]: Size): Model {
  const b = new Builder();
  const lip = h * 0.45;
  b.prism([[d / 2, -h / 2], [d / 2, -h / 2 + lip], [-d / 2, h / 2 - 0.004], [-d / 2, -h / 2]], w, [C.alu, C.aluDark]);
  // keys follow the slope
  const a = Math.atan2(h - 0.004 - lip, d);
  const at = (t: number): [number, number] => [-h / 2 + lip + t * (h - 0.004 - lip) + 0.0016, d / 2 - t * d];
  const cols = 15, rows = 5, kw = (w * 0.92) / cols, kd = (d * 0.78) / rows;
  for (let r = 0; r < rows; r++) {
    const t = 0.12 + (r + 0.5) * (0.78 / rows);
    const [y, z] = at(t);
    if (r === 0) { // space bar row
      b.box(kw * 6.5, 0.003, kd * 0.78, [0, y, z], 0x1b1e23, "detail", [a, 0, 0]);
      for (const s of [-1, 1]) b.box(kw * 3, 0.003, kd * 0.78, [s * kw * 5.2, y, z], 0x1b1e23, "detail", [a, 0, 0]);
      continue;
    }
    for (let c = 0; c < cols; c++) b.box(kw * 0.84, 0.003, kd * 0.78, [-w * 0.46 + kw / 2 + c * kw, y, z], 0x1b1e23, "detail", [a, 0, 0]);
  }
  return b.build();
}

export function remote([w, h, d]: Size): Model {
  const b = new Builder();
  b.rbox(w, h, d, Math.min(h * 0.45, 0.009), [0, 0, 0], [C.graphite, C.ink]);
  const top = h / 2 + 0.0004;
  b.cyl(w * 0.14, w * 0.14, 0.002, [w * 0.18, top, d * 0.38], 0xd64545, "detail", undefined, 16); // power
  b.torus(w * 0.22, 0.0022, [0, top + 0.0004, d * 0.12], C.alu, "detail", X90); // d-pad ring
  b.cyl(w * 0.1, w * 0.1, 0.002, [0, top, d * 0.12], C.slate, "detail", undefined, 16);
  topGrid(b, 3, 4, [w * 0.18, 0.002, d * 0.045], [w * 0.08, d * 0.02], [0, top, -d * 0.2], C.slate); // number keys
  b.box(0.004, 0.0015, 0.002, [0, 0, d / 2 + 0.0006], C.blueLed, "led"); // IR window
  return b.build();
}

export function opticalDrive([w, h, d]: Size): Model {
  const b = new Builder();
  b.rbox(w, h, d, Math.min(h * 0.4, 0.006), [0, 0, 0], [C.graphite, C.ink]);
  const top = h / 2 + 0.0003;
  b.torus(Math.min(w, d) * 0.36, 0.0012, [0, top - 0.0008, -d * 0.02], C.aluDark, "detail", X90); // disc lid line
  b.cyl(Math.min(w, d) * 0.06, Math.min(w, d) * 0.06, 0.0012, [0, top, -d * 0.02], C.alu, "detail", undefined, 18);
  b.box(w * 0.6, 0.0016, 0.0012, [0, -h * 0.05, d / 2 + 0.0004], C.port, "detail"); // tray seam
  b.box(0.004, 0.0015, 0.0012, [w * 0.38, -h * 0.05, d / 2 + 0.0004], C.green, "led");
  return b.build();
}

export function speakerphone([w, h, d]: Size): Model {
  const b = new Builder();
  const r = Math.min(w, d) / 2;
  b.cyl(r * 0.94, r, h * 0.7, [0, -h / 2 + h * 0.35, 0], C.graphite, "body", undefined, 40);
  b.cyl(r * 0.86, r * 0.94, h * 0.3, [0, h / 2 - h * 0.15, 0], C.ink, "body", undefined, 40); // speaker grille
  for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) { // round grille of holes
    if (Math.hypot(i, j) > 4.2) continue;
    b.box(r * 0.07, 0.0008, r * 0.07, [i * r * 0.15, h / 2 - 0.0002, j * r * 0.15], 0x07080a, "detail");
  }
  b.torus(r * 0.9, 0.0018, [0, h / 2 - 0.0012, 0], C.green, "led", X90); // call status ring
  for (const a of [0, 1, 2]) {
    const t = Math.PI / 2 + (a - 1) * 0.5;
    b.cyl(0.006, 0.006, 0.002, [Math.cos(t) * r * 0.62, h / 2 + 0.0004, Math.sin(t) * r * 0.62], C.alu, "detail", undefined, 14); // keys
  }
  return b.build();
}

export function webcam([w, h, d]: Size): Model {
  const b = new Builder();
  const camH = h * 0.62, camY = h / 2 - camH / 2;
  b.rbox(w, camH, d * 0.8, camH * 0.48, [0, camY, d * 0.1], [C.graphite, C.ink]);
  b.rbox(w * 0.96, camH * 0.86, 0.004, camH * 0.4, [0, camY, d / 2 - 0.002], 0x0c0e11); // glass front
  b.cyl(camH * 0.26, camH * 0.26, 0.003, [0, camY, d / 2 + 0.0004], C.lens, "detail", X90, 24);
  b.torus(camH * 0.27, 0.0012, [0, camY, d / 2 + 0.0004], C.aluDark, "detail");
  b.cyl(camH * 0.1, camH * 0.1, 0.002, [0, camY, d / 2 + 0.0016], 0x1b3a5c, "detail", X90, 14);
  b.box(0.003, 0.003, 0.0012, [w * 0.3, camY, d / 2 + 0.0004], C.green, "led");
  // folding clip that hangs over a monitor
  b.box(w * 0.3, h - camH, 0.006, [0, -h / 2 + (h - camH) / 2, -d / 2 + 0.003], C.ink);
  b.box(w * 0.3, 0.006, d * 0.7, [0, -h / 2 + 0.003, -d / 2 + d * 0.35], C.ink);
  return b.build();
}

function slate(b: Builder, [w, h, d]: Size, bezel: number, round: number, frame: number): void {
  b.rbox(w, h, d, round, [0, 0, 0], frame); // aluminium frame, lying screen-up
  const top = h / 2 + 0.0003;
  b.rbox(w - 0.003, 0.0012, d - 0.003, round * 0.8, [0, top - 0.0006, 0], C.ink); // glass front
  b.box(w - bezel * 2, 0.0008, d - bezel * 2, [0, top, 0], FLAT_SCREEN);
}

export function tablet([w, h, d]: Size): Model {
  const b = new Builder();
  slate(b, [w, h, d], 0.012, 0.01, C.aluDark);
  const top = h / 2 + 0.0008;
  topGrid(b, 5, 3, [0.014, 0.0005, 0.014], [0.018, 0.016], [0, top, -d * 0.12], 0x5d97c7); // home screen
  b.cyl(0.0018, 0.0018, 0.0006, [0, top, -d / 2 + 0.006], 0x07080a, "detail", undefined, 10); // camera
  return b.build();
}

export function smartphone([w, h, d]: Size): Model {
  const b = new Builder();
  slate(b, [w, h, d], 0.004, 0.009, C.slate);
  const top = h / 2 + 0.0008;
  topGrid(b, 4, 5, [0.009, 0.0005, 0.009], [0.006, 0.008], [0, top, -d * 0.04], 0x5d97c7);
  b.cyl(0.0022, 0.0022, 0.0006, [0, top, -d / 2 + 0.008], 0x07080a, "detail", undefined, 10); // punch-hole camera
  b.box(w * 0.02, 0.004, d * 0.12, [w / 2, h * 0.05, -d * 0.18], C.alu, "detail"); // side keys
  return b.build();
}

export function router4g([w, h, d]: Size): Model {
  const b = new Builder();
  const bodyH = h * 0.86;
  b.rbox(w, bodyH, d * 0.9, 0.012, [0, -h / 2 + bodyH / 2, d * 0.05], [C.pearl, C.mist]);
  // two antennas folded back along the top rear corners
  for (const s of [-1, 1]) b.rbox(0.014, h * 0.3, d * 0.55, 0.006, [s * (w / 2 - 0.007), h / 2 - h * 0.15, -d / 2 + d * 0.275], C.ink);
  const f = d / 2 + 0.0006;
  // signal bars, then the lights for power / internet / Wi-Fi
  for (let i = 0; i < 4; i++) b.box(0.004, 0.003 + i * 0.002, 0.0012, [-w * 0.3 + i * 0.007, -h / 2 + bodyH * 0.55 + i * 0.001, f], C.slate, "detail");
  b.grid(3, 1, [0.004, 0.002, 0.0012], [0.008, 0], [w * 0.15, -h / 2 + bodyH * 0.55, f], C.slate, "detail");
  b.box(0.004, 0.002, 0.0012, [w * 0.32, -h / 2 + bodyH * 0.55, f], C.green, "led");
  b.grid(10, 1, [0.003, bodyH * 0.12, 0.0012], [0.006, 0], [0, -h / 2 + bodyH * 0.22, f], C.mist, "detail"); // vents
  return b.build();
}

export function drone([w, h, d]: Size): Model {
  const b = new Builder();
  const r = Math.min(w, d) * 0.17; // propeller radius
  const a = Math.min(w, d) / 2 - r; // motor offset on each axis
  const propY = h / 2 - 0.0015, motorH = h * 0.22, motorY = propY - 0.002 - motorH / 2;
  const bodyY = motorY - motorH * 0.3;
  b.rbox(w * 0.24, h * 0.32, d * 0.36, 0.02, [0, bodyY, 0], [C.slate, C.graphite]);
  b.box(w * 0.12, 0.004, d * 0.08, [0, bodyY + h * 0.16 + 0.001, d * 0.04], C.ink, "detail"); // top cover
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const len = Math.hypot(a, a);
    b.rbox(len, 0.012, 0.016, 0.005, [sx * a / 2, motorY - motorH * 0.25, sz * a / 2], C.graphite, "body", [0, -Math.atan2(sz, sx), 0]);
    b.cyl(0.016, 0.018, motorH, [sx * a, motorY, sz * a], C.ink, "body", undefined, 18);
    b.cyl(0.006, 0.006, 0.004, [sx * a, propY - 0.002, sz * a], C.alu, "detail", undefined, 12);
    b.cyl(r, r, 0.003, [sx * a, propY, sz * a], 0x9aa7b5, "glass", undefined, 32); // spinning blur
    b.box(r * 1.9, 0.0015, 0.008, [sx * a, propY - 0.0004, sz * a], C.ink, "detail", [0, sx * sz * 0.6, 0]);
  }
  // landing skids and a camera gimbal under the nose
  for (const s of [-1, 1]) {
    b.box(0.006, bodyY - h * 0.16 + h / 2, 0.006, [s * w * 0.08, (bodyY - h * 0.16 - h / 2) / 2, 0], C.ink);
    b.rbox(0.008, 0.006, d * 0.32, 0.003, [s * w * 0.08, -h / 2 + 0.003, 0], C.ink);
  }
  b.add(new THREE.SphereGeometry(0.018, 18, 12), [0, bodyY - h * 0.18, d * 0.15], C.ink);
  b.cyl(0.008, 0.008, 0.004, [0, bodyY - h * 0.18, d * 0.15 + 0.018], 0x1b3a5c, "detail", X90, 14);
  b.box(0.004, 0.003, 0.002, [0, bodyY, d * 0.18 + 0.001], C.green, "led");
  return b.build();
}

/** "อื่น ๆ" and anything new: a tidy device box with a front panel, a type-colour line and a status light */
export function genericDevice([w, h, d]: Size, accent: string): Model {
  const b = new Builder();
  const r = Math.min(w, h, d) * 0.1;
  b.rbox(w, h, d, r, [0, 0, 0], [C.slate, C.graphite]);
  const f = d / 2 + 0.0006;
  b.rbox(w * 0.86, h * 0.8, 0.003, r * 0.6, [0, 0, d / 2 - 0.0008], [0x252a31, C.ink]);
  b.box(w * 0.5, Math.max(0.002, h * 0.012), 0.0012, [0, h * 0.28, f], accent, "detail");
  b.grid(6, 1, [w * 0.04, h * 0.22, 0.0012], [w * 0.025, 0], [w * 0.12, -h * 0.12, f], 0x07080a, "detail");
  b.box(Math.max(0.004, w * 0.02), Math.max(0.003, h * 0.012), 0.0015, [-w * 0.32, -h * 0.28, f], C.green, "led");
  return b.build();
}
