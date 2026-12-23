import * as THREE from "three";
import { type IconName, icon } from "../ui/kit/icon";

export interface LabelColors { bg: string; fg: string; sub: string; line: string }
const FONT = '"IBM Plex Sans Thai","Noto Sans Thai",sans-serif';

function roundRect(x: CanvasRenderingContext2D, w: number, h: number, r: number): void {
  x.beginPath();
  x.moveTo(r, 0);
  x.arcTo(w, 0, w, h, r);
  x.arcTo(w, h, 0, h, r);
  x.arcTo(0, h, 0, 0, r);
  x.arcTo(0, 0, w, 0, r);
  x.closePath();
}

/**
 * A camera-facing text label drawn on a canvas. Text is drawn as text — never parsed.
 * `width` is metres in the world, or — with `screen` — a fraction of the view height so the label keeps
 * the same on-screen size at any zoom (used for room names and markers on large floors).
 */
export function makeLabel(title: string, sub: string | null, colors: LabelColors, width = 0.9, screen = false,
  accent: string | null = null): THREE.Sprite {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = sub ? 120 : 76;
  const x = c.getContext("2d");
  if (x) {
    roundRect(x, c.width, c.height, 18);
    x.fillStyle = colors.bg;
    x.fill();
    x.lineWidth = 3;
    x.strokeStyle = colors.line;
    x.stroke();
    if (accent) { // a bar down the left edge in the type colour (rack labels)
      x.save();
      x.clip();
      x.fillStyle = accent;
      x.fillRect(0, 0, 14, c.height);
      x.restore();
    }
    const fit = (s: string, size: number, weight: number) => {
      let z = size;
      x.font = `${weight} ${z}px ${FONT}`;
      while (x.measureText(s).width > c.width - 40 && z > 14) x.font = `${weight} ${(z -= 2)}px ${FONT}`;
    };
    x.textAlign = "center";
    x.textBaseline = "middle";
    x.fillStyle = colors.fg;
    fit(title, 36, 600);
    x.fillText(title, c.width / 2, sub ? 42 : c.height / 2 + 2);
    if (sub) {
      x.fillStyle = colors.sub;
      fit(sub, 26, 500);
      x.fillText(sub, c.width / 2, 88);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false,
    sizeAttenuation: !screen }));
  s.scale.set(width, (width * c.height) / c.width, 1);
  s.renderOrder = 10;
  return s;
}

/** Lucide icon as an SVG data URL in a given stroke colour (serialised from the DOM, never from markup strings). */
export function iconUrl(name: IconName, stroke: string): string {
  const svg = icon(name, { size: 64 });
  svg.setAttribute("stroke", stroke);
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(svg));
}

