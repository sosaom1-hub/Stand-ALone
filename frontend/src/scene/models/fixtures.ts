/** Building fixtures in 3D: desks with legs (long counters get a solid base), cabinets, walls with a cap, doors. */
import * as THREE from "three";
import { Builder } from "./kit";
import type { Size } from "./network";

const shade = (c: number, k: number) => new THREE.Color(c).multiplyScalar(k).getHex();

/**
 * One merged mesh for a fixture of `kind` sized [w, h, d], centred on the origin (top at +h/2).
 * Returns null for kinds that aren't solid (labels, openings).
 */
export function buildFixture(kind: string, [w, h, d]: Size, color: number): THREE.Mesh | null {
  const b = new Builder();
  switch (kind) {
    case "desk": {
      const top = Math.min(0.035, h * 0.1);
      const legH = h - top;
      b.rbox(w, top, d, 0.006, [0, h / 2 - top / 2, 0], color);
      const dark = shade(color, 0.45);
      if (w > 2.4 || d > 1.3) {
        // a counter: recessed solid base all round
        const inset = Math.min(0.08, d * 0.08);
        b.box(w - 2 * inset, legH, d - 2 * inset, [0, -h / 2 + legH / 2, 0], shade(color, 0.7));
        b.box(w - 2 * inset + 0.004, 0.06, d - 2 * inset + 0.004, [0, -h / 2 + 0.03, 0], dark); // kick plate
      } else {
        const leg = 0.04;
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          b.box(leg, legH, leg, [sx * (w / 2 - leg / 2 - 0.03), -h / 2 + legH / 2, sz * (d / 2 - leg / 2 - 0.03)], 0x4b525c);
        }
        if (d >= 0.5) b.box(w - 0.16, legH * 0.45, 0.012, [0, h / 2 - top - legH * 0.225, -d / 2 + 0.06], dark); // modesty panel
      }
      break;
    }
    case "cabinet": {
      b.rbox(w, h, d, 0.006, [0, 0, 0], color);
      const doors = Math.max(1, Math.round(w / 0.45));
      const dw = w / doors;
      for (let i = 1; i < doors; i++) b.box(0.003, h * 0.94, 0.002, [-w / 2 + i * dw, 0, d / 2 + 0.0005], shade(color, 0.6));
      for (let i = 0; i < doors; i++) {
        b.box(0.012, Math.min(0.12, h * 0.2), 0.012, [-w / 2 + (i + 0.5) * dw + (i % 2 ? -dw * 0.3 : dw * 0.3), h * 0.15, d / 2 + 0.006], 0xb6bdc6);
      }
      break;
    }
    case "wall":
    case "partition":
    case "glass_wall":
    case "window":
    case "column": {
      const cap = Math.min(0.02, h * 0.05);
      b.box(w, h - cap, d, [0, -cap / 2, 0], color);
      b.box(w, cap, d, [0, h / 2 - cap / 2, 0], shade(color, 0.65)); // a darker top edge reads as thickness
      break;
    }
    case "door":
      b.box(w, h, d, [0, 0, 0], color);
      b.box(0.02, 0.02, d + 0.04, [w * 0.38, -h * 0.05, 0], 0xb6bdc6);
      break;
    default:
      return null;
  }
  const m = b.build().body;
  m.removeFromParent();
  return m;
}
