/**
 * The two-line label above a rack: "Main Server Rack / ตู้ Rack เซิร์ฟเวอร์หลัก", with a bar in the
 * rack type's colour. Racks without a label show their name. Hidden with the rest by the "ป้ายชื่อ" button.
 */
import type * as THREE from "three";
import type { RackLabel } from "../api/types";
import { type LabelColors, makeLabel } from "./labels";

export function rackLabelText(name: string, label: RackLabel | undefined): { title: string; sub: string | null } {
  return { title: label?.title || name, sub: label?.subtitle || null };
}

/** screen-sized, like room names, so it reads at any zoom */
export function makeRackLabel(name: string, label: RackLabel | undefined, colors: LabelColors, accent: string): THREE.Sprite {
  const { title, sub } = rackLabelText(name, label);
  return makeLabel(title, sub, colors, sub ? 0.17 : 0.13, true, accent);
}
