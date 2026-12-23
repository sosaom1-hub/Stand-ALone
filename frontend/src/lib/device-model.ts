/**
 * Which 3D model a device is drawn with. Most devices are drawn as their type; two types have a second look:
 *  - UPS: in a rack it is a 19" unit; anywhere else it is a client tower UPS (under a desk, beside a PC);
 *  - printer: a copier / multifunction machine (Apeos, DocuCentre, bizhub…) is a floor-standing MFP.
 * `size` replaces the type's default box when the second look has its own real-world size.
 * The device's own `look` decides (set by the copier card or in the asset form, so a rename never changes it);
 * only devices without one (from before, or imported) are guessed from their name.
 */
import type { Look, PlacementMode } from "../api/types";

export type Size = [w: number, h: number, d: number];

/** a line-interactive tower UPS, about 1–1.5 kVA */
export const UPS_TOWER_SIZE: Size = [0.15, 0.23, 0.38];
/** an A3 colour MFP with document feeder, two-tray module and stand */
export const MFP_SIZE: Size = [0.6, 1.14, 0.66];

const MFP_WORDS = /apeos|docucentre|docuprint\s*c5|c3070|\bmfp\b|copier|ถ่ายเอกสาร|bizhub|imagerunner|workcentre|altalink|versalink|taskalfa|e-studio/i;

export interface DeviceRef { type_code: string; name?: string | null; vendor?: string | null; model?: string | null; look?: Look | null }

export function modelFor(a: DeviceRef, mode: PlacementMode): { code: string; size: Size | null } {
  if (a.type_code === "ups") return mode === "rack_u" ? { code: "ups", size: null } : { code: "ups_tower", size: UPS_TOWER_SIZE };
  if (a.type_code === "printer") {
    const mfp = a.look ? a.look === "mfp" : MFP_WORDS.test(`${a.name ?? ""} ${a.vendor ?? ""} ${a.model ?? ""}`);
    if (mfp) return { code: "mfp", size: MFP_SIZE };
  }
  return { code: a.type_code, size: null };
}

/** Extra cards in the arrange panel's "เพิ่มใหม่" tab: a second look of a type, added under a name that picks it. */
export const NEW_LOOKS: { type_code: string; look: Look; th: string; en: string; keywords: string; newName: string }[] = [
  { type_code: "printer", look: "mfp", th: "เครื่องถ่ายเอกสาร", en: "Copier / MFP", keywords: "copier mfp multifunction apeos ถ่ายเอกสาร",
    newName: "เครื่องถ่ายเอกสาร ใหม่" },
];

/** The body that creates a new device from a card: the copier card's name also saves its look. */
export function newBody(type_code: string, name: string): { name: string; type_code: string; look?: Look } {
  const second = NEW_LOOKS.find((l) => l.type_code === type_code && l.newName === name);
  return second ? { name, type_code, look: second.look } : { name, type_code };
}
