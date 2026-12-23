/** What icon each asset type / fixture kind uses, and vendor brand marks (Simple Icons, CC0). */
import {
  type SimpleIcon, siAcer, siApple, siAsus, siCisco, siDell, siEpson, siFortinet, siHp, siHuawei, siLenovo, siLg, siMikrotik,
  siNetgear, siPaloaltonetworks, siPanasonic, siQnap, siSamsung, siSchneiderelectric, siSynology, siTplink, siUbiquiti,
  siVeeam, siVmware,
} from "simple-icons";
import { h } from "./dom";
import type { IconName } from "../ui/kit/icon";

export const TYPE_ICON: Record<string, IconName> = {
  rack: "server-cog", mini_rack: "archive", server: "server", switch: "network", router: "router", firewall: "shield",
  storage: "database", ups: "battery-charging", fiber: "cable", access_point: "wifi", cctv: "cctv", nvr: "video",
  pabx: "phone-call", face_scanner: "scan-face", door_access: "fingerprint", pc: "computer", laptop: "laptop",
  monitor: "monitor", printer: "printer", ip_phone: "phone", tv_display: "tv", other: "package",
  // — types from the FM-IT-01-01 register
  gpu: "gpu", storage_external: "hard-drive", mouse: "mouse", keyboard: "keyboard", remote: "tablet",
  optical_drive: "disc", microphone: "mic", webcam: "webcam", tablet: "tablet", smartphone: "smartphone",
  router_4g: "radio-tower", drone: "plane",
  // — server room systems
  aircon: "air-vent", cdu: "fan", dehumidifier: "droplets", electrical_panel: "zap", fire_suppression: "fire-extinguisher",
  // — a temperature/humidity sensor read through Grafana
  env_sensor: "thermometer",
};

export const typeIcon = (code: string): IconName => TYPE_ICON[code] ?? "package";

export const FIXTURE_ICON: Record<string, IconName> = {
  wall: "brick-wall", partition: "columns", glass_wall: "window", door: "door-open", opening: "door",
  window: "square", desk: "table", cabinet: "archive", column: "rect", label: "type", decor: "leaf",
};

/** Vendor name (as typed in the register) → mark. Only brands Simple Icons actually carries. */
const MARKS: [RegExp, SimpleIcon][] = [
  [/\bcisco\b/i, siCisco], [/\bhp\b|hewlett/i, siHp], [/synology/i, siSynology], [/\bqnap\b/i, siQnap],
  [/schneider/i, siSchneiderelectric], [/panasonic/i, siPanasonic], [/\bdell\b/i, siDell], [/lenovo/i, siLenovo],
  [/ubiquiti|unifi/i, siUbiquiti], [/fortinet|fortigate/i, siFortinet], [/palo ?alto/i, siPaloaltonetworks],
  [/mikrotik/i, siMikrotik], [/tp-?link/i, siTplink], [/huawei/i, siHuawei], [/epson/i, siEpson], [/samsung/i, siSamsung],
  [/\blg\b/i, siLg], [/\basus\b/i, siAsus], [/\bacer\b/i, siAcer], [/\bapple\b/i, siApple], [/vmware/i, siVmware],
  [/netgear/i, siNetgear], [/veeam/i, siVeeam],
];

/** A small badge identifying the manufacturer: its brand mark, or its initials when there is none. */
export function vendorBadge(vendor: string | null | undefined): HTMLElement | null {
  const v = (vendor ?? "").trim();
  if (!v) return null;
  const mark = MARKS.find(([re]) => re.test(v))?.[1];
  if (!mark) {
    const initials = v.replace(/[^A-Za-z0-9ก-๙]/g, "").slice(0, 2).toUpperCase();
    return h("span", { class: "vendor initials", title: v, "aria-hidden": "true" }, initials || "?");
  }
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", mark.path);
  svg.append(path);
  const el = h("span", { class: "vendor", title: mark.title, style: `--brand:#${mark.hex}` });
  el.append(svg);
  return el;
}
