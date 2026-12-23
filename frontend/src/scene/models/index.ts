/** One procedural model per asset type. Pure: builds geometry only, no renderer needed. */
import { accessPoint, cctv } from "./ceiling";
import { doorAccess, faceScanner, ipPhone, laptop, monitor, pabx, pc, printer, tvDisplay } from "./endpoints";
import type { Model } from "./kit";
import { type Size, rackUnit } from "./network";
import { mfp, upsTower } from "./office";
import { drone, genericDevice, gpu, keyboard, mouse, opticalDrive, portableDrive, remote, router4g, smartphone, speakerphone, tablet, webcam } from "./peripherals";
import { rack } from "./rack";
import { aircon, cdu, dehumidifier, electricalPanel, envSensor, fireSuppression } from "./room-systems";

export { STATUS_COLORS, setDetail, setStatus, type Model, type Status } from "./kit";
export type { Size } from "./network";

const RACK_GEAR = new Set(["server", "switch", "router", "firewall", "storage", "ups", "fiber", "nvr"]);

/** Build the model for an asset type at a size ([w, h, d] metres), with the type colour as accent. */
export function buildModel(code: string, size: Size, accent: string): Model {
  if (RACK_GEAR.has(code)) return rackUnit(code, size, accent);
  switch (code) {
    case "ups_tower": return upsTower(size);
    case "mfp": return mfp(size, accent);
    case "rack": return rack(size, accent, true);
    case "mini_rack": return rack(size, accent, false);
    case "access_point": return accessPoint(size);
    case "cctv": return cctv(size);
    case "pabx": return pabx(size, accent);
    case "face_scanner": return faceScanner(size);
    case "door_access": return doorAccess(size);
    case "pc": return pc(size);
    case "laptop": return laptop(size);
    case "monitor": return monitor(size);
    case "printer": return printer(size, accent);
    case "ip_phone": return ipPhone(size);
    case "tv_display": return tvDisplay(size);
    case "gpu": return gpu(size, accent);
    case "storage_external": return portableDrive(size);
    case "mouse": return mouse(size);
    case "keyboard": return keyboard(size);
    case "remote": return remote(size);
    case "optical_drive": return opticalDrive(size);
    case "microphone": return speakerphone(size);
    case "webcam": return webcam(size);
    case "tablet": return tablet(size);
    case "smartphone": return smartphone(size);
    case "router_4g": return router4g(size);
    case "drone": return drone(size);
    case "aircon": return aircon(size);
    case "cdu": return cdu(size);
    case "dehumidifier": return dehumidifier(size);
    case "electrical_panel": return electricalPanel(size);
    case "fire_suppression": return fireSuppression(size);
    case "env_sensor": return envSensor(size);
    default: return genericDevice(size, accent);
  }
}
