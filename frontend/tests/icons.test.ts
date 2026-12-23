import { describe, expect, it } from "vitest";
import { FIXTURE_ICON, TYPE_ICON, typeIcon, vendorBadge } from "../src/lib/icons";
import { FIXTURE_KINDS } from "../src/plan2d/kinds";
import { ICONS } from "../src/ui/kit/icon";

const TYPES = ["rack", "mini_rack", "server", "switch", "router", "firewall", "storage", "ups", "fiber", "access_point", "cctv",
  "nvr", "pabx", "face_scanner", "door_access", "pc", "laptop", "monitor", "printer", "ip_phone", "tv_display", "other"];

describe("asset type icons", () => {
  it("every seeded type has its own Lucide icon", () => {
    for (const t of TYPES) {
      expect(TYPE_ICON[t], t).toBeDefined();
      expect(ICONS[TYPE_ICON[t]!], t).toBeDefined();
    }
  });
  it("unknown types fall back to a box", () => {
    expect(typeIcon("something_new")).toBe("package");
  });
  it("every fixture kind has an icon", () => {
    for (const k of Object.keys(FIXTURE_KINDS)) expect(ICONS[FIXTURE_ICON[k]!], k).toBeDefined();
  });
});

describe("vendor badges", () => {
  it("draws the brand mark for known vendors (case/extra words ignored)", () => {
    const el = vendorBadge("CISCO Systems")!;
    expect(el.getAttribute("title")).toBe("Cisco");
    const svg = el.querySelector("svg")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg.querySelector("path")?.getAttribute("d")?.length).toBeGreaterThan(10);
    expect(svg.getAttribute("aria-hidden")).toBe("true");
  });
  it("falls back to initials when there is no mark", () => {
    const el = vendorBadge("Aruba")!;
    expect(el.textContent).toBe("AR");
    expect(el.classList.contains("initials")).toBe(true);
  });
  it("nothing for an empty vendor", () => {
    expect(vendorBadge(null)).toBeNull();
    expect(vendorBadge("  ")).toBeNull();
  });
});
