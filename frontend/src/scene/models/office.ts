/**
 * Second looks of two types (lib/device-model.ts):
 *  - a client tower UPS — the box under a desk next to a PC, glossy front, display, power button with a status ring;
 *  - a floor-standing A3 multifunction copier in the spirit of an office colour MFP: paper drawers on a stand,
 *    print engine, inner output tray, scanner with document feeder and a tilting touch panel.
 * No maker names or logos: only the shapes and finishes of the class of machine.
 */
import { Builder, C, type Model, SCREEN } from "./kit";
import type { Size } from "./network";

const X90: [number, number, number] = [Math.PI / 2, 0, 0];

export function upsTower([w, h, d]: Size): Model {
  const b = new Builder();
  const foot = 0.008;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    b.box(0.03, foot, 0.04, [sx * (w / 2 - 0.025), -h / 2 + foot / 2, sz * (d / 2 - 0.04)], C.rubber);
  }
  const bodyH = h - foot;
  const y0 = -h / 2 + foot;
  const cy = y0 + bodyH / 2;
  // shell: matte graphite, slightly narrower than the glossy front so the front reads as a separate fascia
  b.rbox(w * 0.97, bodyH, d - 0.02, 0.012, [0, cy, -0.01], C.graphite);
  // glossy front fascia, raked back towards the top
  const fz = d / 2;
  b.prism([[fz, y0], [fz, y0 + bodyH * 0.62], [fz - 0.03, y0 + bodyH], [fz - 0.03 - 0.012, y0 + bodyH], [fz - 0.03 - 0.012, y0]],
    w, [0x2c323b, 0x101317]);
  // display, set into the raked part
  const slope = Math.atan2(0.03, bodyH * 0.38);
  const ly = y0 + bodyH * 0.8, lz = fz - 0.03 * ((ly - (y0 + bodyH * 0.62)) / (bodyH * 0.38)) + 0.0012;
  b.box(w * 0.56, bodyH * 0.12, 0.0015, [0, ly, lz], [0x7fd0ff, 0x1d5a8a], "body", [-slope, 0, 0]);
  b.grid(3, 1, [w * 0.12, 0.0025, 0.0012], [w * 0.05, 0], [0, ly - bodyH * 0.1, lz - 0.003], C.slate, "detail");
  // power button with a status ring around it
  const by = y0 + bodyH * 0.42;
  b.cyl(0.013, 0.013, 0.004, [0, by, fz + 0.001], C.alu, "body", X90, 28);
  b.torus(0.017, 0.0016, [0, by, fz + 0.0006], C.green, "led");
  // side ventilation, a fine slot pattern on both flanks
  for (const sx of [-1, 1]) {
    b.grid(1, 9, [0.0012, 0.004, d * 0.42], [0, 0.007], [sx * (w * 0.485 + 0.0006), cy + bodyH * 0.06, -d * 0.12], C.ink);
  }
  // a thin satin band where the shell meets the fascia
  b.box(w * 0.975, 0.004, 0.004, [0, y0 + bodyH - 0.002, fz - 0.044], C.aluDark, "detail");
  return b.build();
}

export function mfp([w, h, d]: Size, accent: string): Model {
  const b = new Builder();
  const y0 = -h / 2;
  // casters on a dark plinth
  const caster = 0.03, plinth = 0.04;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    b.cyl(0.014, 0.014, 0.016, [sx * (w / 2 - 0.06), y0 + 0.014, sz * (d / 2 - 0.08)], C.rubber, "body", [0, 0, Math.PI / 2], 14);
  }
  b.rbox(w * 0.96, plinth, d * 0.92, 0.006, [0, y0 + caster + plinth / 2, -d * 0.02], C.slate);

  // four paper drawers (two-tray module + stand), each with a handle recess and a paper gauge
  const trayY0 = y0 + caster + plinth, trayH = 0.11, trays = 4;
  const bodyD = d * 0.9, bodyZ = -d / 2 + bodyD / 2;
  const front = bodyZ + bodyD / 2;
  b.rbox(w, trayH * trays, bodyD, 0.008, [0, trayY0 + (trayH * trays) / 2, bodyZ], C.mist);
  for (let i = 0; i < trays; i++) {
    const ty = trayY0 + trayH * (i + 0.5);
    b.rbox(w * 0.97, trayH - 0.006, 0.012, 0.004, [0, ty, front + 0.004], C.pearl);
    b.box(w * 0.3, 0.012, 0.004, [0, ty + trayH * 0.28, front + 0.009], C.slate, "detail"); // handle recess
    b.box(0.012, trayH * 0.4, 0.002, [w * 0.4, ty - 0.005, front + 0.0105], C.ink, "detail"); // paper gauge
  }

  // print engine: front cover with a dark accent band and the toner door seam
  const engY0 = trayY0 + trayH * trays, engH = 0.32;
  b.rbox(w, engH, bodyD, 0.012, [0, engY0 + engH / 2, bodyZ], C.pearl);
  b.box(w * 0.995, 0.03, bodyD * 0.995, [0, engY0 + 0.015, bodyZ], [C.slate, C.ink]); // accent band
  b.box(0.002, engH * 0.78, 0.002, [-w * 0.1, engY0 + engH * 0.52, front + 0.0006], C.mist, "detail"); // door seam
  b.box(w * 0.18, 0.008, 0.002, [w * 0.27, engY0 + engH * 0.86, front + 0.0006], accent, "detail"); // colour flash
  // bypass tray folded on the right flank
  b.rbox(0.012, engH * 0.4, bodyD * 0.55, 0.004, [w / 2 - 0.006, engY0 + engH * 0.45, bodyZ], C.mist);

  // inner output tray: a dark recess with paper in it, open at the front
  const outY0 = engY0 + engH, outH = 0.12;
  b.box(w, outH, bodyD * 0.24, [0, outY0 + outH / 2, -d / 2 + bodyD * 0.12], C.pearl); // back column
  b.box(w * 0.18, outH, bodyD * 0.76, [w / 2 - w * 0.09, outY0 + outH / 2, front - bodyD * 0.38], C.pearl); // right column
  b.box(w * 0.82, 0.01, bodyD * 0.74, [-w * 0.09, outY0 + 0.005, front - bodyD * 0.37], C.slate); // tray floor
  b.box(w * 0.5, 0.006, bodyD * 0.42, [-w * 0.12, outY0 + 0.013, front - bodyD * 0.4], 0xf6f7f8); // printed sheets

  // scanner with platen, then the document feeder on top
  const scanY0 = outY0 + outH, scanH = 0.09;
  b.rbox(w, scanH, bodyD, 0.01, [0, scanY0 + scanH / 2, bodyZ], C.pearl);
  b.box(w * 0.99, 0.005, bodyD * 0.99, [0, scanY0 + scanH - 0.0025, bodyZ], C.mist);
  const adfY0 = scanY0 + scanH, adfH = h / 2 - adfY0;
  const adfD = bodyD * 0.86, adfZ = -d / 2 + adfD / 2;
  b.rbox(w * 0.96, adfH * 0.55, adfD, 0.012, [0, adfY0 + (adfH * 0.55) / 2, adfZ], C.mist);
  b.rbox(w * 0.3, adfH * 0.45, adfD * 0.9, 0.01, [w * 0.31, adfY0 + adfH * 0.55 + (adfH * 0.45) / 2, adfZ], C.pearl); // feeder head
  b.box(w * 0.58, 0.006, adfD * 0.8, [-w * 0.15, adfY0 + adfH - 0.003, adfZ], C.alu); // document tray
  b.box(w * 0.56, 0.003, adfD * 0.62, [-w * 0.15, adfY0 + adfH * 0.62, adfZ + adfD * 0.05], 0xf6f7f8, "detail"); // originals

  // tilting colour touch panel on a short arm, standing out in front of the scanner, facing the user
  const tilt = (35 * Math.PI) / 180;
  const pw = w * 0.42, ph = 0.15, pt = 0.014;
  const room = d / 2 - front; // space in front of the body
  const px = w * 0.18, py = scanY0 + scanH * 0.35, pz = front + room * 0.45;
  b.rbox(0.06, 0.022, room * 0.7, 0.006, [px, py - 0.03, front + room * 0.3], C.slate); // arm
  b.rbox(pw, ph, pt, 0.006, [px, py, pz], C.ink, "body", [-tilt, 0, 0]);
  const n = [Math.sin(tilt), Math.cos(tilt)] as const; // panel face normal (y, z)
  b.box(pw * 0.88, ph * 0.8, 0.0012, [px, py + n[0] * (pt / 2 + 0.0004), pz + n[1] * (pt / 2 + 0.0004)], SCREEN, "body", [-tilt, 0, 0]);
  const ly = py - Math.cos(tilt) * ph * 0.44, lz = pz + Math.sin(tilt) * ph * 0.44;
  b.box(0.01, 0.003, 0.002, [px + pw * 0.4, ly + n[0] * (pt / 2 + 0.0006), lz + n[1] * (pt / 2 + 0.0006)], C.green, "led", [-tilt, 0, 0]);
  return b.build();
}
