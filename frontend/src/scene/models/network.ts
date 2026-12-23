/** 19-inch style gear: switch, router, firewall, server, NAS, UPS, fibre patch panel, NVR. */
import { Builder, C, type Model, SCREEN } from "./kit";

export type Size = [w: number, h: number, d: number];

export function rackUnit(code: string, [w, h, d]: Size, accent: string): Model {
  const b = new Builder();
  const ear = Math.min(0.018, w * 0.05);
  const fz = d / 2;
  const fw = w - 2 * ear;
  const fh = h * 0.86;
  const top = fh / 2;
  b.rbox(fw, h, d - 0.004, 0.003, [0, 0, -0.002], C.graphite);
  // mounting ears (full width, at the front) with screw holes
  for (const s of [-1, 1]) {
    b.box(ear, h, 0.003, [s * (w / 2 - ear / 2), 0, fz - 0.0015], C.steel);
    b.cyl(0.0025, 0.0025, 0.001, [s * (w / 2 - ear / 2), 0, fz + 0.0002], C.port, "detail", [Math.PI / 2, 0, 0], 8);
  }
  b.box(fw, fh, 0.004, [0, 0, fz - 0.002], [0x20252c, C.ink]);
  // 2U and up: brushed handles on the ears
  if (h >= 0.08) for (const s of [-1, 1]) b.rbox(0.008, fh * 0.7, 0.007, 0.003, [s * (w / 2 - ear / 2), 0, fz + 0.0005], C.alu, "detail");
  const f = fz + 0.0006; // just proud of the front panel
  // maker badge in the type colour
  b.box(Math.min(0.03, fw * 0.08), Math.min(0.005, fh * 0.16), 0.001, [-fw / 2 + 0.024, top - 0.006, f], accent, "detail");

  const ports = (cols: number, rows: number, x: number, color: number = C.port) =>
    b.grid(cols, rows, [0.011, Math.min(0.009, fh * 0.26), 0.0012], [0.0025, 0.003], [x, -fh * 0.06, f], color);

  switch (code) {
    case "switch":
      ports(12, 2, fw * 0.02);
      b.grid(12, 1, [0.003, 0.002, 0.001], [0.0105, 0], [fw * 0.02, top - 0.004, f], C.green); // link lights
      ports(4, 1, fw * 0.38, C.steel); // SFP cages
      break;
    case "router":
      ports(4, 1, fw * 0.05);
      ports(1, 1, fw * 0.3, C.blueLed); // console
      b.grid(4, 1, [0.003, 0.002, 0.001], [0.0105, 0], [fw * 0.05, top - 0.004, f], C.green);
      break;
    case "firewall":
      ports(8, 1, fw * 0.1);
      ports(2, 1, fw * 0.36, C.steel);
      b.box(fw * 0.16, fh * 0.42, 0.001, [-fw * 0.27, -fh * 0.05, f], SCREEN, "detail"); // status display
      break;
    case "server":
    case "storage": {
      const bays = code === "server" ? 4 : 4;
      const bayRows = code === "server" ? 2 : 1;
      const bw = fw * (code === "server" ? 0.1 : 0.17);
      b.grid(bays, bayRows, [bw, fh * (bayRows === 2 ? 0.38 : 0.7), 0.0015], [0.004, 0.004], [-fw * 0.12, -fh * 0.02, f], C.steel);
      b.grid(bays, bayRows, [bw * 0.7, 0.002, 0.001], [0.004 + bw * 0.3, fh * (bayRows === 2 ? 0.38 : 0.7) - 0.002],
        [-fw * 0.12, -fh * 0.02 + 0.003, f + 0.0008], C.green); // drive activity
      b.grid(10, 1, [0.003, fh * 0.6, 0.001], [0.004, 0], [fw * 0.32, 0, f], C.port); // vents
      b.cyl(0.004, 0.004, 0.002, [-fw * 0.44, -fh * 0.15, f], C.metal, "detail", [Math.PI / 2, 0, 0], 12); // power
      break;
    }
    case "ups":
      b.box(fw * 0.16, fh * 0.45, 0.001, [-fw * 0.3, fh * 0.1, f], [0x7fd0ff, 0x1d5a8a], "detail"); // LCD
      b.grid(3, 1, [0.007, 0.007, 0.0015], [0.004, 0], [-fw * 0.3, -fh * 0.3, f], C.metal);
      b.grid(16, 1, [0.003, fh * 0.6, 0.001], [0.005, 0], [fw * 0.18, 0, f], C.port);
      break;
    case "fiber":
      b.grid(12, 2, [0.008, Math.min(0.008, fh * 0.25), 0.0012], [0.004, 0.006], [0, -fh * 0.05, f], 0x2f6fd6);
      break;
    case "nvr":
    default:
      b.box(fw * 0.14, fh * 0.35, 0.001, [-fw * 0.3, 0, f], SCREEN, "detail");
      b.grid(2, 1, [0.009, 0.004, 0.0012], [0.004, 0], [-fw * 0.08, -fh * 0.1, f], C.port); // USB
      b.grid(14, 1, [0.003, fh * 0.5, 0.001], [0.005, 0], [fw * 0.22, 0, f], C.port);
      break;
  }
  // rear: power supply with socket, fan grilles — what you see from behind a rack
  const bz = -d / 2 - 0.0006;
  b.box(fw * 0.18, fh * 0.8, 0.0012, [fw * 0.36, 0, bz], C.steel, "detail");
  b.box(0.014, Math.min(0.01, fh * 0.5), 0.0012, [fw * 0.36, 0, bz - 0.0004], C.port, "detail");
  for (const x of [-0.3, -0.12]) b.grid(4, 1, [0.003, fh * 0.7, 0.0012], [0.003, 0], [fw * x, 0, bz], C.port);
  // status LED, top right of the front
  b.box(0.006, Math.min(0.004, fh * 0.15), 0.0015, [fw / 2 - 0.016, top - 0.006, f], C.green, "led");
  return b.build();
}
