/** Ceiling gear: access point (dome + light ring) and CCTV (bullet on a bracket). Both hang below their top face. */
import { Builder, C, type Model } from "./kit";
import type { Size } from "./network";

const X90: [number, number, number] = [Math.PI / 2, 0, 0];

export function accessPoint([w, h, d]: Size): Model {
  const b = new Builder();
  const bodyH = h * 0.7;
  const bodyBottom = h / 2 - bodyH;
  b.rbox(w, bodyH, d, Math.min(w, d) * 0.18, [0, h / 2 - bodyH / 2, 0], [C.pearl, C.mist]);
  b.cyl(Math.min(w, d) * 0.3, Math.min(w, d) * 0.34, h - bodyH, [0, -h / 2 + (h - bodyH) / 2, 0], C.mist);
  b.cyl(0.012, 0.012, 0.0008, [0, -h / 2 - 0.0004, 0], 0x9aa4ae, "detail", undefined, 16); // logo dot
  b.torus(Math.min(w, d) * 0.38, 0.0028, [0, bodyBottom, 0], C.green, "led", X90);
  return b.build();
}

export function cctv([w, h, d]: Size): Model {
  const b = new Builder();
  const plateR = w / 2;
  const plateZ = -d / 2 + plateR;
  const rH = Math.min(w * 0.36, h * 0.34);
  const housingY = -h / 2 + rH;
  b.cyl(plateR, plateR, 0.012, [0, h / 2 - 0.006, plateZ], C.white);
  const armH = h / 2 - 0.012 - housingY;
  b.cyl(0.011, 0.014, armH, [0, h / 2 - 0.012 - armH / 2, plateZ], C.white, "body", undefined, 12);
  b.cyl(rH, rH, d * 0.82, [0, housingY, d / 2 - d * 0.41], C.white, "body", X90);
  b.box(rH * 2.3, 0.004, d * 0.78, [0, housingY + rH + 0.002, d / 2 - d * 0.39], C.offwhite); // sun shade
  b.cyl(rH * 0.72, rH * 0.72, 0.003, [0, housingY, d / 2 + 0.0005], C.lens, "detail", X90);
  b.cyl(rH * 0.3, rH * 0.3, 0.002, [0, housingY, d / 2 + 0.002], 0x1b3a5c, "detail", X90, 12); // glass of the lens
  b.torus(rH * 0.85, 0.0018, [0, housingY, d / 2 - 0.0005], 0x4a1010, "detail"); // IR ring
  b.box(0.004, 0.004, 0.0015, [rH * 0.55, housingY + rH * 0.6, d / 2], C.green, "led");
  return b.build();
}
