/** Floor-standing rack and wall cabinet: frame, glass panels (contents stay visible), rails, handle, casters. */
import { Builder, C, type Model } from "./kit";
import type { Size } from "./network";

export function rack([w, h, d]: Size, accent: string, casters = true): Model {
  const b = new Builder();
  const post = Math.min(0.035, w * 0.07);
  const wheel = casters ? 0.032 : 0;
  const plinth = 0.05;
  const top = 0.04;
  const innerH = h - wheel - plinth - top;
  const midY = -h / 2 + wheel + plinth + innerH / 2;

  if (casters) {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      b.box(0.03, 0.006, 0.03, [sx * (w / 2 - 0.05), -h / 2 + wheel - 0.003, sz * (d / 2 - 0.05)], C.steel);
      b.cyl(0.013, 0.013, 0.014, [sx * (w / 2 - 0.05), -h / 2 + 0.013, sz * (d / 2 - 0.05)], C.rubber, "body", [0, 0, Math.PI / 2], 12);
      b.box(0.004, wheel - 0.006, 0.004, [sx * (w / 2 - 0.05), -h / 2 + (wheel - 0.006) / 2 + 0.002, sz * (d / 2 - 0.05)], C.steel, "detail");
    }
  }
  b.box(w, plinth, d, [0, -h / 2 + wheel + plinth / 2, 0], C.panel);
  b.rbox(w, top, d, 0.006, [0, h / 2 - top / 2, 0], C.graphite);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    b.box(post, innerH, post, [sx * (w / 2 - post / 2), midY, sz * (d / 2 - post / 2)], C.graphite);
  }
  // 19" mounting rails front and back, silver
  for (const sx of [-1, 1]) for (const z of [d / 2 - 0.07, -d / 2 + 0.07]) {
    b.box(0.016, innerH, 0.008, [sx * (w / 2 - post - 0.03), midY, z], C.metal, "detail");
  }
  // top vent slots and a maker badge in the type colour
  b.grid(6, 1, [w * 0.08, 0.002, 0.001], [w * 0.03, 0], [0, h / 2 - top / 2, d / 2 + 0.0006], C.port);
  b.box(Math.min(0.09, w * 0.16), 0.01, 0.0015, [-w / 2 + post + 0.07, h / 2 - top / 2, d / 2 + 0.001], accent, "detail");
  // glass door (front), back and sides — contents stay visible
  b.box(w - 2 * post, innerH, 0.006, [0, midY, d / 2 - 0.003], C.glass, "glass");
  b.box(w - 2 * post, innerH, 0.006, [0, midY, -d / 2 + 0.003], C.glass, "glass");
  for (const sx of [-1, 1]) b.box(0.006, innerH, d - 2 * post, [sx * (w / 2 - 0.003), midY, 0], C.glass, "glass");
  // door handle
  b.rbox(0.014, Math.min(0.14, innerH * 0.3), 0.014, 0.004, [w / 2 - post - 0.03, midY, d / 2 + 0.007], C.alu, "detail");
  return b.build({ pickGlass: true });
}
