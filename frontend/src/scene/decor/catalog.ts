/**
 * The decor catalog: furniture and finishing touches for the floor plan. Not assets — never
 * monitored, never in the table or reports. Each entry draws itself, procedurally, into the box it declares
 * ([w, h, d] metres, centred on the origin, front facing +z) so the plan and the 3D view agree on its size.
 * Desks and low cabinets keep the `desk` / `cabinet` kinds so devices can still be put on them (surfaceAt).
 */
import * as THREE from "three";
import type { Builder } from "../models/kit";

export type Size3 = [w: number, h: number, d: number];
export type CategoryId = "plants" | "storage" | "desks" | "seating" | "office";
export interface DecorEntry {
  id: string; th: string; en: string; category: CategoryId; keywords: string[];
  /** the fixture kind it is saved as */
  kind: "decor" | "desk" | "cabinet";
  size: Size3;
  /** height of the bottom above the floor, for things that hang (metres; default 0) */
  z?: number;
  /** hangs on a wall: may overlap one (clock, sign) */
  onWall?: boolean;
  /** main colour; `props.color` replaces it */
  color: number;
  build(b: Builder, s: Size3, main: number): void;
}

export const CATEGORIES: { id: CategoryId; th: string; en: string }[] = [
  { id: "plants", th: "ต้นไม้", en: "Plants" },
  { id: "storage", th: "ตู้และชั้นวาง", en: "Storage" },
  { id: "desks", th: "โต๊ะ", en: "Desks & tables" },
  { id: "seating", th: "ที่นั่ง", en: "Seating" },
  { id: "office", th: "ของแต่งออฟฟิศ", en: "Office" },
];

const K = { leaf: 0x3f8f4f, leafLight: 0x5aa867, pot: 0xd9d4cc, soil: 0x4a3a2c, wood: 0xb08a5e, darkWood: 0x6b4f35,
  metal: 0x8a939e, dark: 0x2b3038, white: 0xf1f3f5, fabric: 0x3d5a80, steel: 0xb6bdc6, blue: 0x8fc3e8, screen: 0x1d5a8a } as const;
const shade = (c: number, k: number) => new THREE.Color(c).multiplyScalar(k).getHex();
const sphere = (b: Builder, r: number, pos: [number, number, number], c: number) => b.add(new THREE.SphereGeometry(r, 14, 10), pos, c);
const ZROT: [number, number, number] = [Math.PI / 2, 0, 0];

/** drawers or doors on the +z face: a body set back, fronts, handles that reach the front of the box */
function fronts(b: Builder, [w, h, d]: Size3, main: number, rows: number, cols: number): void {
  const back = 0.03;
  b.rbox(w, h, d - back, 0.006, [0, 0, -back / 2], main);
  const fw = w / cols, fh = h / rows, gap = 0.006;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = -w / 2 + fw * (c + 0.5), y = h / 2 - fh * (r + 0.5);
    b.box(fw - gap, fh - gap, 0.01, [x, y, d / 2 - back + 0.005], shade(main, 0.92));
    b.box(Math.min(0.12, fw * 0.4), 0.014, 0.018, [x, y + fh * 0.3, d / 2 - 0.009], K.steel);
  }
}

function legs(b: Builder, w: number, d: number, y0: number, legH: number, inset = 0.03, t = 0.04, c: number = K.metal): void {
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    b.box(t, legH, t, [sx * (w / 2 - t / 2 - inset), y0 + legH / 2, sz * (d / 2 - t / 2 - inset)], c);
  }
}

export const CATALOG: DecorEntry[] = [
  // ---- plants
  { id: "plant-tall", th: "ต้นไม้กระถางสูง", en: "Tall potted plant", category: "plants", keywords: ["tree", "ficus", "กระถาง"],
    kind: "decor", size: [0.5, 1.6, 0.5], color: K.leaf,
    build(b, [w, h, d], main) {
      const r = Math.min(w, d) / 2, y0 = -h / 2, potH = h * 0.24;
      b.cyl(r * 0.62, r * 0.46, potH, [0, y0 + potH / 2, 0], K.pot);
      b.cyl(r * 0.58, r * 0.58, 0.01, [0, y0 + potH - 0.005, 0], K.soil);
      b.cyl(0.02, 0.025, h * 0.4, [0, y0 + potH + h * 0.2, 0], K.darkWood);
      sphere(b, r * 0.9, [0, y0 + h * 0.58, 0], main);
      sphere(b, r * 0.75, [r * 0.18, y0 + h * 0.74, -r * 0.1], shade(main, 1.15));
      sphere(b, r * 0.62, [0, h / 2 - r * 0.62, 0], main);
    } },
  { id: "plant-desk", th: "กระถางเล็กบนโต๊ะ", en: "Desk plant", category: "plants", keywords: ["succulent", "small", "เล็ก"],
    kind: "decor", size: [0.18, 0.3, 0.18], color: K.leafLight,
    build(b, [w, h, d], main) {
      const r = Math.min(w, d) / 2, y0 = -h / 2;
      b.cyl(r * 0.8, r * 0.6, h * 0.4, [0, y0 + h * 0.2, 0], K.white);
      sphere(b, r * 0.95, [0, h / 2 - r * 0.95, 0], main);
    } },
  { id: "plant-hanging", th: "ไม้แขวน", en: "Hanging plant", category: "plants", keywords: ["hanging", "ivy", "แขวน"],
    kind: "decor", size: [0.35, 0.6, 0.35], z: 1.9, color: K.leaf,
    build(b, [w, h, d], main) {
      const r = Math.min(w, d) / 2, y0 = -h / 2;
      b.cyl(0.004, 0.004, h * 0.22, [0, h / 2 - h * 0.11, 0], K.dark);
      b.cyl(r * 0.7, r * 0.5, h * 0.16, [0, h / 2 - h * 0.3, 0], K.pot);
      sphere(b, r * 0.95, [0, h / 2 - h * 0.45, 0], main);
      sphere(b, r * 0.45, [r * 0.4, y0 + r * 0.45 + h * 0.08, 0], shade(main, 1.1));
      sphere(b, r * 0.4, [-r * 0.35, y0 + r * 0.4, r * 0.2], main);
    } },
  { id: "planter-box", th: "กระบะต้นไม้แบ่งโซน", en: "Planter divider", category: "plants", keywords: ["divider", "hedge", "แบ่งโซน"],
    kind: "decor", size: [1.2, 0.9, 0.35], color: K.leaf,
    build(b, [w, h, d], main) {
      const y0 = -h / 2, boxH = h * 0.45;
      b.rbox(w, boxH, d, 0.01, [0, y0 + boxH / 2, 0], K.darkWood);
      b.rbox(w * 0.96, h - boxH, d * 0.9, 0.06, [0, y0 + boxH + (h - boxH) / 2, 0], main);
    } },

  // ---- storage
  { id: "filing-2", th: "ตู้เอกสาร 2 ลิ้นชัก", en: "Filing cabinet, 2 drawers", category: "storage", keywords: ["file", "drawer", "ลิ้นชัก"],
    kind: "decor", size: [0.46, 0.72, 0.62], color: 0x9aa3ad, build(b, s, main) { fronts(b, s, main, 2, 1); } },
  { id: "filing-4", th: "ตู้เอกสาร 4 ลิ้นชัก", en: "Filing cabinet, 4 drawers", category: "storage", keywords: ["file", "drawer", "ลิ้นชัก"],
    kind: "decor", size: [0.46, 1.32, 0.62], color: 0x9aa3ad, build(b, s, main) { fronts(b, s, main, 4, 1); } },
  { id: "locker", th: "ตู้ล็อกเกอร์", en: "Locker", category: "storage", keywords: ["locker", "staff"],
    kind: "decor", size: [0.9, 1.8, 0.45], color: 0x7c93b0, build(b, s, main) { fronts(b, s, main, 3, 2); } },
  { id: "bookshelf", th: "ชั้นหนังสือ", en: "Bookshelf", category: "storage", keywords: ["books", "shelf", "หนังสือ", "ชั้นวาง"],
    kind: "decor", size: [0.9, 1.8, 0.32], color: K.wood,
    build(b, [w, h, d], main) {
      const t = 0.02, y0 = -h / 2;
      for (const sx of [-1, 1]) b.box(t, h, d, [sx * (w / 2 - t / 2), 0, 0], main);
      b.box(w - 2 * t, h, 0.006, [0, 0, -d / 2 + 0.003], shade(main, 0.8)); // back panel
      const n = 5;
      for (let i = 0; i <= n; i++) b.box(w - 2 * t, t, d - 0.006, [0, y0 + t / 2 + (h - t) * (i / n), 0.003], main);
      const colors = [0x8b3a3a, 0x2f5d8a, 0xd9a441, 0x3f7d5c, 0x5b4b8a];
      for (let i = 0; i < n; i++) {
        const shelfY = y0 + t + (h - t) * (i / n);
        let x = -w / 2 + t + 0.01;
        for (let k = 0; x < w / 2 - t - 0.06 && k < 9; k++) {
          const bw = 0.03 + ((k * 7 + i * 3) % 4) * 0.008, bh = (h / n) * (0.55 + ((k + i) % 3) * 0.1);
          b.box(bw, bh, d * 0.7, [x + bw / 2, shelfY + bh / 2, 0.003], colors[(k + i) % colors.length] ?? K.dark);
          x += bw + 0.004;
        }
      }
    } },
  { id: "cabinet-low", th: "ตู้เตี้ย (วางของได้)", en: "Low cabinet", category: "storage", keywords: ["sideboard", "credenza", "วางของ"],
    kind: "cabinet", size: [1.2, 0.75, 0.45], color: 0xc9b79c, build(b, s, main) { fronts(b, s, main, 1, 2); } },

  // ---- desks (you can put devices on these)
  { id: "desk-straight", th: "โต๊ะทำงานตรง", en: "Straight desk", category: "desks", keywords: ["workstation", "ทำงาน"],
    kind: "desk", size: [1.4, 0.75, 0.7], color: K.wood,
    build(b, [w, h, d], main) {
      const top = 0.03, y0 = -h / 2;
      b.rbox(w, top, d, 0.006, [0, h / 2 - top / 2, 0], main);
      legs(b, w, d, y0, h - top);
      b.box(w - 0.16, (h - top) * 0.45, 0.012, [0, h / 2 - top - (h - top) * 0.225, -d / 2 + 0.06], shade(main, 0.5));
    } },
  { id: "desk-l", th: "โต๊ะตัว L", en: "L-shaped desk", category: "desks", keywords: ["corner", "มุม"],
    kind: "desk", size: [1.6, 0.75, 1.6], color: K.wood,
    build(b, [w, h, d], main) {
      const top = 0.03, y0 = -h / 2, arm = Math.min(0.7, w / 2, d / 2);
      b.rbox(w, top, arm, 0.006, [0, h / 2 - top / 2, -d / 2 + arm / 2], main);
      b.rbox(arm, top, d - arm, 0.006, [-w / 2 + arm / 2, h / 2 - top / 2, arm / 2], main);
      const t = 0.04, legH = h - top;
      for (const [x, z] of [[-w / 2 + t / 2 + 0.03, -d / 2 + t / 2 + 0.03], [w / 2 - t / 2 - 0.03, -d / 2 + t / 2 + 0.03],
        [w / 2 - t / 2 - 0.03, -d / 2 + arm - t / 2 - 0.03], [-w / 2 + t / 2 + 0.03, d / 2 - t / 2 - 0.03],
        [-w / 2 + arm - t / 2 - 0.03, d / 2 - t / 2 - 0.03]] as [number, number][]) {
        b.box(t, legH, t, [x, y0 + legH / 2, z], K.metal);
      }
    } },
  { id: "table-meeting", th: "โต๊ะประชุม", en: "Meeting table", category: "desks", keywords: ["conference", "ประชุม"],
    kind: "desk", size: [2.4, 0.75, 1.1], color: K.darkWood,
    build(b, [w, h, d], main) {
      const top = 0.04, y0 = -h / 2, legH = h - top;
      b.rbox(w, top, d, Math.min(0.3, d / 2 - 0.01), [0, h / 2 - top / 2, 0], main);
      for (const sx of [-1, 1]) {
        b.box(0.12, legH, d * 0.5, [sx * w * 0.3, y0 + legH / 2, 0], K.dark);
        b.box(0.5, 0.03, d * 0.7, [sx * w * 0.3, y0 + 0.015, 0], K.dark);
      }
    } },
  { id: "counter", th: "เคาน์เตอร์", en: "Counter", category: "desks", keywords: ["reception", "ต้อนรับ"],
    kind: "desk", size: [2.4, 1.05, 0.6], color: K.white,
    build(b, [w, h, d], main) {
      const top = 0.04, inset = 0.05;
      b.box(w, top, d, [0, h / 2 - top / 2, 0], K.wood);
      b.box(w - inset * 2, h - top, d - inset, [0, -top / 2, inset / 2], main);
    } },

  // ---- seating
  { id: "chair-office", th: "เก้าอี้สำนักงาน", en: "Office chair", category: "seating", keywords: ["chair", "เก้าอี้"],
    kind: "decor", size: [0.6, 1.05, 0.6], color: K.dark,
    build(b, [w, h, d], main) {
      const y0 = -h / 2, r = Math.min(w, d) / 2;
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        b.box(r * 0.9, 0.03, 0.05, [Math.cos(a) * r * 0.45, y0 + 0.06, Math.sin(a) * r * 0.45], K.dark, "body", [0, -a, 0]);
        b.cyl(0.03, 0.03, 0.04, [Math.cos(a) * r * 0.86, y0 + 0.02, Math.sin(a) * r * 0.86], K.dark);
      }
      b.cyl(0.025, 0.03, h * 0.35, [0, y0 + h * 0.25, 0], K.metal);
      b.rbox(w * 0.85, 0.08, d * 0.85, 0.03, [0, y0 + h * 0.45, 0.02], main);
      b.rbox(w * 0.8, h * 0.45, 0.06, 0.03, [0, y0 + h * 0.75, -d / 2 + 0.06], main);
      for (const sx of [-1, 1]) b.box(0.04, 0.03, d * 0.45, [sx * w * 0.4, y0 + h * 0.58, 0], K.dark);
    } },
  { id: "sofa", th: "โซฟา", en: "Sofa", category: "seating", keywords: ["couch", "lounge", "รับแขก"],
    kind: "decor", size: [1.8, 0.8, 0.85], color: K.fabric,
    build(b, [w, h, d], main) {
      const y0 = -h / 2, arm = 0.16, seatH = h * 0.5;
      b.box(w, 0.08, d, [0, y0 + 0.04, 0], K.dark);
      b.rbox(w - 2 * arm, seatH - 0.08, d - 0.2, 0.04, [0, y0 + 0.08 + (seatH - 0.08) / 2, 0.1], main);
      b.rbox(w - 2 * arm, h - 0.08, 0.2, 0.05, [0, y0 + 0.08 + (h - 0.08) / 2, -d / 2 + 0.1], shade(main, 0.9));
      for (const sx of [-1, 1]) b.rbox(arm, h * 0.72 - 0.08, d, 0.05, [sx * (w / 2 - arm / 2), y0 + 0.08 + (h * 0.72 - 0.08) / 2, 0], shade(main, 0.85));
    } },
  { id: "chair-guest", th: "เก้าอี้รับแขก", en: "Guest chair", category: "seating", keywords: ["visitor", "waiting", "รอ"],
    kind: "decor", size: [0.6, 0.85, 0.6], color: 0x8a6d4b,
    build(b, [w, h, d], main) {
      const y0 = -h / 2, seat = h * 0.53;
      legs(b, w, d, y0, seat - 0.05, 0.04, 0.035, K.metal);
      b.rbox(w, 0.06, d, 0.02, [0, y0 + seat - 0.03, 0], main);
      b.rbox(w, h - seat, 0.05, 0.02, [0, y0 + seat + (h - seat) / 2, -d / 2 + 0.025], main);
    } },

  // ---- office touches
  { id: "whiteboard", th: "ไวท์บอร์ด", en: "Whiteboard", category: "office", keywords: ["board", "กระดาน"],
    kind: "decor", size: [1.8, 1.2, 0.05], color: K.white,
    build(b, [w, h, d], main) {
      b.box(w, h, d * 0.5, [0, 0, -d / 4], K.steel);
      b.box(w - 0.04, h - 0.04, d * 0.5, [0, 0, d / 4 - 0.002], main);
      b.box(w * 0.4, 0.02, d * 0.5, [0, -h / 2 + 0.01, d / 4], K.steel);
    } },
  { id: "water-dispenser", th: "ตู้กดน้ำ", en: "Water dispenser", category: "office", keywords: ["water", "cooler", "น้ำ"],
    kind: "decor", size: [0.32, 1.05, 0.35], color: K.white,
    build(b, [w, h, d], main) {
      const y0 = -h / 2, bodyH = h * 0.7;
      b.rbox(w, bodyH, d, 0.02, [0, y0 + bodyH / 2, 0], main);
      b.cyl(w * 0.4, w * 0.42, h - bodyH, [0, y0 + bodyH + (h - bodyH) / 2, 0], K.blue);
      for (const sx of [-1, 1]) b.box(0.03, 0.04, 0.03, [sx * 0.05, y0 + bodyH * 0.7, d / 2 - 0.015], sx < 0 ? 0x2f80ed : 0xe05252);
    } },
  { id: "copier", th: "เครื่องถ่ายเอกสาร", en: "Copier (decor)", category: "office", keywords: ["photocopier", "printer", "ถ่ายเอกสาร"],
    kind: "decor", size: [0.6, 1.2, 0.65], color: K.white,
    build(b, [w, h, d], main) {
      const y0 = -h / 2, base = h * 0.45;
      b.rbox(w, base, d, 0.01, [0, y0 + base / 2, 0], shade(main, 0.9));
      b.rbox(w, h * 0.45, d, 0.02, [0, y0 + base + h * 0.225, 0], main);
      b.box(w * 0.95, h * 0.1, d * 0.9, [0, h / 2 - h * 0.05, -d * 0.05], K.dark);
      b.box(w * 0.3, 0.02, d * 0.2, [w * 0.25, h / 2 - h * 0.1 - 0.01, d / 2 - d * 0.1], K.screen);
      for (let i = 0; i < 3; i++) b.box(w * 0.9, 0.006, 0.01, [0, y0 + base * (0.3 + i * 0.25), d / 2 - 0.005], K.dark);
    } },
  // a mobile TV stand (user's photo, floor 5 banquet room): wheeled base, two posts, a shelf, the mounting rails a
  // TV hangs on, a camera shelf on top. The TV, camera and mini PC on it are devices, placed by height.
  { id: "tv-cart", th: "ขาตั้งทีวีมีล้อ (TV Stand)", en: "TV stand on wheels", category: "office",
    keywords: ["tv stand", "trolley", "cart", "mobile", "ทีวี", "ขาตั้ง", "รถเข็น", "ประชุม"],
    kind: "decor", size: [1.0, 1.75, 0.6], color: K.dark,
    build(b, [w, h, d], main) {
      const y0 = -h / 2, wheel = 0.04, baseY = y0 + wheel * 2 + 0.025, postX = w * 0.2, postZ = -d * 0.13;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        b.cyl(wheel, wheel, 0.03, [sx * (w / 2 - 0.06), y0 + wheel, sz * (d / 2 - 0.07)], K.dark, "body", [0, 0, Math.PI / 2], 16);
      }
      b.rbox(w * 0.9, 0.05, d * 0.95, 0.012, [0, baseY, 0], main);
      const postH = h - (baseY + 0.025 - y0) - 0.03;
      for (const sx of [-1, 1]) b.box(0.06, postH, 0.05, [sx * postX, baseY + 0.025 + postH / 2, postZ], main);
      b.box(w * 0.6, 0.025, d * 0.5, [0, y0 + 0.72, d * 0.04], main);
      for (const y of [1.0, 1.42]) b.box(w * 0.72, 0.04, 0.025, [0, y0 + y, postZ + 0.04], K.metal);
      b.box(0.05, 0.03, 0.05, [0, h / 2 - 0.035, postZ], K.metal);
      b.box(w * 0.36, 0.02, d * 0.3, [0, h / 2 - 0.01, postZ + 0.02], main);
    } },
  { id: "rug", th: "พรม", en: "Rug", category: "office", keywords: ["carpet", "mat", "พื้น"],
    kind: "decor", size: [2.0, 0.01, 1.4], color: 0x6b7f99,
    build(b, [w, h, d], main) {
      b.box(w, h * 0.9, d, [0, -h * 0.05, 0], shade(main, 0.7));
      b.box(w - 0.12, h, d - 0.12, [0, 0, 0], main);
    } },
  { id: "lamp-floor", th: "โคมไฟตั้งพื้น", en: "Floor lamp", category: "office", keywords: ["light", "ไฟ"],
    kind: "decor", size: [0.35, 1.6, 0.35], color: 0xf3e3c3,
    build(b, [w, h, d], main) {
      const r = Math.min(w, d) / 2, y0 = -h / 2, shadeH = h * 0.2;
      b.cyl(r * 0.8, r * 0.85, 0.03, [0, y0 + 0.015, 0], K.dark);
      b.cyl(0.012, 0.012, h - shadeH, [0, y0 + (h - shadeH) / 2, 0], K.metal);
      b.cyl(r * 0.6, r * 0.97, shadeH, [0, h / 2 - shadeH / 2, 0], main);
    } },
  { id: "bin", th: "ถังขยะ", en: "Waste bin", category: "office", keywords: ["trash", "rubbish", "ขยะ"],
    kind: "decor", size: [0.3, 0.4, 0.3], color: 0x5c6b7a,
    build(b, [w, h, d], main) {
      const r = Math.min(w, d) / 2;
      b.cyl(r, r * 0.85, h - 0.02, [0, -0.01, 0], main);
      b.cyl(r, r, 0.02, [0, h / 2 - 0.01, 0], shade(main, 0.7));
    } },
  { id: "clock", th: "นาฬิกาแขวน", en: "Wall clock", category: "office", keywords: ["time", "เวลา"],
    kind: "decor", size: [0.3, 0.3, 0.04], z: 1.9, onWall: true, color: K.white,
    build(b, [w, h, d], main) {
      const r = Math.min(w, h) / 2;
      b.cyl(r, r, d * 0.7, [0, 0, -d * 0.15], K.dark, "body", ZROT);
      b.cyl(r * 0.9, r * 0.9, d * 0.3, [0, 0, d * 0.35 - 0.001], main, "body", ZROT);
      b.box(0.008, r * 0.6, 0.004, [0, r * 0.3, d / 2 - 0.002], K.dark);
      b.box(r * 0.45, 0.008, 0.004, [r * 0.22, 0, d / 2 - 0.002], K.dark);
    } },
  { id: "company-sign", th: "ป้ายบริษัท", en: "Company sign", category: "office", keywords: ["logo", "brand", "โลโก้"],
    kind: "decor", size: [1.2, 0.4, 0.03], z: 1.6, onWall: true, color: 0x1f4e8c,
    build(b, [w, h, d], main) {
      b.box(w, h, d * 0.6, [0, 0, -d * 0.2], main);
      b.box(w * 0.7, h * 0.18, d * 0.4, [-w * 0.05, h * 0.08, d * 0.3], K.white);
      b.box(w * 0.45, h * 0.08, d * 0.4, [-w * 0.17, -h * 0.18, d * 0.3], shade(K.white, 0.85));
      b.cyl(h * 0.28, h * 0.28, d * 0.4, [w * 0.36, 0, d * 0.3], K.white, "body", ZROT);
    } },
];

const BY_ID = new Map(CATALOG.map((e) => [e.id, e]));
export const byId = (id: string): DecorEntry | undefined => BY_ID.get(id);

const norm = (s: string) => s.normalize("NFC").toLowerCase();
const HAY = new Map(CATALOG.map((e) => {
  const c = CATEGORIES.find((x) => x.id === e.category);
  return [e.id, norm([e.th, e.en, ...e.keywords, c?.th ?? "", c?.en ?? ""].join(" "))];
}));

/** every word of `q` must appear (Thai, English or a keyword); catalog order is kept */
export function searchDecor(q: string, category?: CategoryId): DecorEntry[] {
  const words = norm(q).split(/\s+/u).filter(Boolean);
  return CATALOG.filter((e) => (!category || e.category === category) && words.every((w) => HAY.get(e.id)?.includes(w)));
}
